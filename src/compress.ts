export interface CompressOptions {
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

const NODE_MODULES_FRAME = /^\s*at\s.*(?:node_modules|node:internal|internal\/)/;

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
    if (NODE_MODULES_FRAME.test(line)) {
      let j = i;
      while (j < lines.length && NODE_MODULES_FRAME.test(lines[j]!)) j++;
      if (j - i > 1) {
        out.push(`${/^\s*/.exec(line)![0]}... ${j - i} library frames`);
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
    if (j - i > 3 && line !== '') {
      out.push(line, `... ${j - i - 2} similar lines`, lines[j - 1]!);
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
    lines.push(l.length > maxLen ? `${l.slice(0, maxLen)}... (+${l.length - maxLen} chars)` : l);
  }
  while (lines.length && lines[0] === '') lines.shift();
  while (lines.length && lines[lines.length - 1] === '') lines.pop();

  if (lines.length > maxLines) {
    const head = Math.ceil(maxLines * 0.6);
    const tail = maxLines - head;
    const omitted = lines.length - head - tail;
    lines = [...lines.slice(0, head), `... ${omitted} lines omitted ...`, ...lines.slice(lines.length - tail)];
  }

  return { text: lines.join('\n'), linesBefore, linesAfter: lines.length };
}
