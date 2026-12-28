export interface CompressOptions {
  /** "diff" keeps hunks as they are and collapses lock, dist and minified files. Default "log". */
  mode?: 'log' | 'diff';
  /** Keep at most this many lines (head and tail are kept). Default 200. */
  maxLines?: number;
  /** Truncate single lines longer than this. Default 400. */
  maxLineLength?: number;
}

export interface CompressResult {
  text: string;
  linesBefore: number;
  linesAfter: number;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g;

/** Turns volatile parts (numbers, hashes, ids, times) into a shape so "similar" lines can be grouped. */
function shape(line: string): string {
  return line
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b[0-9a-f]{7,64}\b/gi, (m) => (/\d/.test(m) ? '<hex>' : m))
    .replace(/\d+(?:[.:,]\d+)*/g, '#');
}

// Lines that report a problem differ only by position ("a.ts(10,5): error ...") and each one matters.
const PROBLEM_LINE = /\b(?:error|fail(?:ed|ure|ing)?|fatal|panic|exception)\b|[a-z](?:Error|Exception)\b|[✕✗✖]/i;
const PROBLEMS_KEPT = 20;

const NODE_MODULES_FRAME = /^\s*at\s.*(?:node_modules|node:internal|internal\/)/;
// JVM frames of the JDK and of common frameworks and test runners.
const JVM_FRAME = /^\s*at\s+(?:java|javax|jdk|sun|kotlin|scala|org\.(?:springframework|junit|gradle|apache)|com\.intellij)[.$/]/;
const PY_LIBRARY_FRAME = /^\s*File ".*(?:[\\/](?:site|dist)-packages[\\/]|[\\/]lib[\\/]python\d|<frozen )[^"]*", line \d+/i;

/** Number of lines taken by the Python library frame at `i` (its `File` line and the source below it), or 0. */
function pythonFrame(lines: string[], i: number): number {
  if (!PY_LIBRARY_FRAME.test(lines[i]!)) return 0;
  const indent = lines[i]!.search(/\S/);
  let j = i + 1;
  while (j < lines.length && lines[j]!.search(/\S/) > indent && !/^\s*File "/.test(lines[j]!)) j++;
  return j - i;
}

const GENERATED_FILE =
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum)$|(?:^|\/)(?:dist|build)\/|\.min\.(?:js|css)$|\.map$/;

/** Replaces each generated file's section of a git diff with a one-line summary. */
function collapseDiff(lines: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const path = /^diff --git a\/.* b\/(.*)$/.exec(lines[i]!)?.[1];
    if (path === undefined || !GENERATED_FILE.test(path)) {
      out.push(lines[i++]!);
      continue;
    }
    let added = 0;
    let removed = 0;
    let inHunk = false;
    for (i++; i < lines.length && !lines[i]!.startsWith('diff --git '); i++) {
      const l = lines[i]!;
      if (l.startsWith('@@')) inHunk = true;
      else if (inHunk && l.startsWith('+')) added++;
      else if (inHunk && l.startsWith('-')) removed++;
    }
    out.push(`${path}: +${added} -${removed} (collapsed)`);
  }
  return out;
}

/** Truncates very long lines and keeps the head and tail of very long output. */
function limit(lines: string[], maxLines: number, maxLen: number): string[] {
  const cut = lines.map((l) => (l.length > maxLen ? `${l.slice(0, maxLen)}... (+${l.length - maxLen} chars)` : l));
  if (cut.length <= maxLines) return cut;
  const head = Math.ceil(maxLines * 0.6);
  const tail = maxLines - head;
  return [...cut.slice(0, head), `... ${cut.length - head - tail} lines omitted ...`, ...cut.slice(cut.length - tail)];
}

/**
 * Shrinks noisy tool output (test runs, build logs, stack traces) without losing the signal:
 * strips ANSI colours and progress bars, collapses repeated and near-identical lines,
 * folds library stack frames and keeps the head and tail of very long output.
 */
export function compressText(input: string, options: CompressOptions = {}): CompressResult {
  const maxLines = options.maxLines ?? 200;
  const maxLen = options.maxLineLength ?? 400;

  const raw = input.replace(ANSI, '').split(/\r?\n/);
  const linesBefore = raw.length;
  if (options.mode === 'diff') {
    const kept = limit(collapseDiff(raw), maxLines, maxLen);
    return { text: kept.join('\n'), linesBefore, linesAfter: kept.length };
  }
  // Progress bars rewrite the same line with \r: keep only the final state.
  let lines = raw.map((l) => {
    const parts = l.split('\r');
    return (parts[parts.length - 1] ?? '').replace(/\s+$/, '');
  });

  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    // Library / runtime stack frames
    const isFrame = (l: string) => NODE_MODULES_FRAME.test(l) || JVM_FRAME.test(l);
    if (isFrame(line)) {
      let j = i;
      while (j < lines.length && isFrame(lines[j]!)) j++;
      if (j - i > 1) {
        out.push(`${/^\s*/.exec(line)![0]}... ${j - i} library frames`);
        i = j;
        continue;
      }
    }

    if (PY_LIBRARY_FRAME.test(line)) {
      let j = i;
      let frames = 0;
      for (let n = pythonFrame(lines, j); n > 0; n = j < lines.length ? pythonFrame(lines, j) : 0) {
        j += n;
        frames++;
      }
      if (frames > 1) {
        out.push(`${/^\s*/.exec(line)![0]}... ${frames} library frames`);
        i = j;
        continue;
      }
    }

    // Identical consecutive lines
    let j = i + 1;
    while (j < lines.length && lines[j] === line) j++;
    if (j - i > 1) {
      out.push(line === '' ? '' : `${line}  (x${j - i})`);
      i = j;
      continue;
    }

    // Near-identical consecutive lines (same shape)
    const sh = shape(line);
    j = i + 1;
    while (j < lines.length && lines[j] !== '' && shape(lines[j]!) === sh) j++;
    const head = PROBLEM_LINE.test(line) ? PROBLEMS_KEPT : 1;
    if (j - i > head + 2 && line !== '') {
      out.push(...lines.slice(i, i + head), `... ${j - i - head - 1} similar lines`, lines[j - 1]!);
      i = j;
      continue;
    }

    out.push(line);
    i++;
  }

  // Collapse runs of blank lines, truncate very long lines
  lines = [];
  for (const l of out) {
    if (l === '' && lines[lines.length - 1] === '') continue;
    lines.push(l);
  }
  while (lines.length && lines[0] === '') lines.shift();
  while (lines.length && lines[lines.length - 1] === '') lines.pop();

  lines = limit(lines, maxLines, maxLen);

  return { text: lines.join('\n'), linesBefore, linesAfter: lines.length };
}
