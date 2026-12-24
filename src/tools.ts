import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compressText } from './compress.js';
import { IGNORED_DIRS, isBinary, loadGitignore, readText, safeResolve, toRel, walkFiles } from './files.js';
import { formatOutline, outline, supportsOutline } from './outline.js';
import { estimateTokens, formatTokens, type Stats } from './tokens.js';

export interface ToolContext {
  root: string;
  stats: Stats;
  maxFileBytes?: number;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run(args: Record<string, unknown>, ctx: ToolContext): string;
}

class ArgError extends Error {}

function str(args: Record<string, unknown>, key: string, required = true): string | undefined {
  const v = args[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw new ArgError(`Missing required argument "${key}"`);
    return undefined;
  }
  if (typeof v !== 'string') throw new ArgError(`Argument "${key}" must be a string`);
  return v;
}

function int(args: Record<string, unknown>, key: string, def: number, min: number, max: number): number {
  const v = args[key];
  if (v === undefined || v === null) return def;
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new ArgError(`Argument "${key}" must be a number`);
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function bool(args: Record<string, unknown>, key: string, def: boolean): boolean {
  const v = args[key];
  return typeof v === 'boolean' ? v : def;
}

const numbered = (lines: string[], from: number) => {
  const w = String(from + lines.length - 1).length;
  return lines.map((l, i) => `${String(from + i).padStart(w)}  ${l}`).join('\n');
};

// ------------------------------------------------------------------ outline

const outlineTool: ToolDef = {
  name: 'outline',
  description:
    'Show the structure of a source file (classes, functions, methods, types, markdown headings) with line numbers, ' +
    'instead of reading the whole file. Use it first, then read_lines for the part you need. ' +
    'Give a folder to get a map of it: the top-level declarations of every source file. ' +
    'Supports JS/TS, Python, Go, Rust, Java, Kotlin, C#, PHP, Swift, Markdown.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'File or folder path relative to the workspace root' } },
    required: ['path'],
  },
  run(args, ctx) {
    const path = str(args, 'path')!;
    const abs = safeResolve(ctx.root, path);
    if (statSync(abs).isDirectory()) return repoMap(path, abs, ctx);
    const text = readText(abs, ctx.maxFileBytes);
    const lines = text.split(/\r?\n/).length;
    const full = estimateTokens(text);
    let out: string;
    if (!supportsOutline(abs)) {
      out = `${toRel(ctx.root, abs)}: ${lines} lines (~${formatTokens(full)} tokens). No outline support for this file type; use read_lines.`;
    } else {
      const items = outline(text, abs);
      out =
        `${toRel(ctx.root, abs)} — ${lines} lines, ~${formatTokens(full)} tokens if read whole, ${items.length} declarations\n` +
        (items.length ? formatOutline(items) : '(no declarations found)');
    }
    ctx.stats.record('outline', out, full);
    return out;
  },
};

const MAP_LINES = 400;
const MAP_PER_FILE = 12;

/** One line per source file with its top-level declarations, so an agent can pick files without opening them. */
function repoMap(path: string, abs: string, ctx: ToolContext): string {
  const rows: string[] = [];
  let files = 0;
  let omitted = 0;
  let baseline = 0;
  for (const f of walkFiles(ctx.root, path, { maxFileBytes: ctx.maxFileBytes })) {
    if (!supportsOutline(f.abs)) continue;
    let text: string;
    try {
      if (isBinary(f.abs)) continue;
      text = readText(f.abs, ctx.maxFileBytes);
    } catch {
      continue;
    }
    files++;
    if (rows.length >= MAP_LINES) {
      omitted++;
      continue;
    }
    baseline += estimateTokens(text);
    const top = outline(text, f.abs).filter((d) => d.depth === 0);
    const names = top.slice(0, MAP_PER_FILE).map((d) => `${d.name}:${d.line}`);
    if (top.length > MAP_PER_FILE) names.push(`+${top.length - MAP_PER_FILE} more`);
    rows.push(names.length ? `${f.rel}  ${names.join(', ')}` : f.rel);
  }
  const head =
    `${toRel(ctx.root, abs)}: ${files} source file${files === 1 ? '' : 's'} (name:line)` +
    (omitted ? `, ${omitted} not shown; map a subfolder to see them` : '');
  const out = [head, ...rows].join('\n');
  ctx.stats.record('outline', out, baseline);
  return out;
}

// ------------------------------------------------------------------ read_lines

const readLinesTool: ToolDef = {
  name: 'read_lines',
  description: 'Read a line range of a file (with line numbers). Max 400 lines per call. Pair with outline / search / find_symbol.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      start: { type: 'integer', minimum: 1, description: 'First line (1-based)' },
      end: { type: 'integer', minimum: 1, description: 'Last line (inclusive). Default start+99' },
    },
    required: ['path', 'start'],
  },
  run(args, ctx) {
    const path = str(args, 'path')!;
    const abs = safeResolve(ctx.root, path);
    const text = readText(abs, ctx.maxFileBytes);
    const all = text.split(/\r?\n/);
    const start = int(args, 'start', 1, 1, all.length);
    const end = int(args, 'end', start + 99, start, Math.min(all.length, start + 399));
    const out = `${toRel(ctx.root, abs)} lines ${start}-${end} of ${all.length}\n` + numbered(all.slice(start - 1, end), start);
    ctx.stats.record('read_lines', out, estimateTokens(text));
    return out;
  },
};

// ------------------------------------------------------------------ search

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const searchTool: ToolDef = {
  name: 'search',
  description:
    'Search file contents in the workspace (skips node_modules, .git, dist, build, binaries and .gitignore matches). ' +
    'Returns compact results grouped by file, long lines shortened. Literal text by default; set regex=true for a regular expression.',
  inputSchema: {
    type: 'object',
    properties: {
      pattern: { type: 'string' },
      path: { type: 'string', description: 'Directory or file to search. Default: workspace root' },
      glob: { type: 'string', description: 'Filter files, e.g. "*.ts" or "src/**/*.{js,ts}"' },
      regex: { type: 'boolean', default: false },
      case_sensitive: { type: 'boolean', default: false },
      max_results: { type: 'integer', default: 50, maximum: 500 },
      context: { type: 'integer', default: 0, maximum: 5, description: 'Lines of context around each match' },
    },
    required: ['pattern'],
  },
  run(args, ctx) {
    const pattern = str(args, 'pattern')!;
    const max = int(args, 'max_results', 50, 1, 500);
    const context = int(args, 'context', 0, 0, 5);
    // 'm' so ^ and $ work per line in the whole-file prefilter too
    const flags = bool(args, 'case_sensitive', false) ? 'm' : 'im';
    let re: RegExp;
    try {
      re = new RegExp(bool(args, 'regex', false) ? pattern : escapeRe(pattern), flags);
    } catch (e) {
      throw new ArgError(`Invalid regex: ${(e as Error).message}`);
    }
    const groups: string[] = [];
    let total = 0;
    let shown = 0;
    let files = 0;
    let baselineChars = 0;
    for (const f of walkFiles(ctx.root, str(args, 'path', false) ?? '.', { glob: str(args, 'glob', false), maxFileBytes: ctx.maxFileBytes })) {
      let text: string;
      try {
        if (isBinary(f.abs)) continue;
        text = readText(f.abs, ctx.maxFileBytes);
      } catch {
        continue;
      }
      if (!re.test(text)) continue;
      const lines = text.split(/\r?\n/);
      const hits: string[] = [];
      let lastPrinted = -1;
      for (let i = 0; i < lines.length; i++) {
        if (!re.test(lines[i]!)) continue;
        total++;
        if (shown >= max) continue;
        shown++;
        const from = Math.max(0, i - context, lastPrinted + 1);
        const to = Math.min(lines.length - 1, i + context);
        if (lastPrinted !== -1 && from > lastPrinted + 1) hits.push('    ...');
        for (let k = from; k <= to; k++) {
          const l = lines[k]!.trim();
          const short = l.length > 160 ? l.slice(0, 157) + '...' : l;
          hits.push(`  ${k + 1}${k === i ? ':' : '-'} ${short}`);
        }
        lastPrinted = to;
      }
      baselineChars += text.length; // without this tool the agent would open the matching file
      if (hits.length) {
        files++;
        groups.push(`${f.rel}\n${hits.join('\n')}`);
      }
    }
    const head =
      total === 0
        ? `No matches for ${JSON.stringify(pattern)}.`
        : `${total} match${total === 1 ? '' : 'es'} in ${files} file${files === 1 ? '' : 's'}` +
          (shown < total ? ` (showing first ${shown}; narrow with path/glob or raise max_results)` : '');
    const out = [head, ...groups].join('\n');
    ctx.stats.record('search', out, Math.ceil(baselineChars / 4));
    return out;
  },
};

// ------------------------------------------------------------------ find_symbol

const findSymbolTool: ToolDef = {
  name: 'find_symbol',
  description:
    'Find where a function, class, method or type is defined and return just that definition (plus a few lines), ' +
    'instead of searching and reading whole files.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Exact symbol name, e.g. "parseConfig" or "UserService"' },
      path: { type: 'string', description: 'Directory to search. Default: workspace root' },
      lines: { type: 'integer', default: 30, maximum: 200, description: 'How many lines of the definition to show' },
    },
    required: ['name'],
  },
  run(args, ctx) {
    const name = str(args, 'name')!;
    const n = int(args, 'lines', 30, 1, 200);
    const results: string[] = [];
    let baseline = 0;
    for (const f of walkFiles(ctx.root, str(args, 'path', false) ?? '.', { maxFileBytes: ctx.maxFileBytes })) {
      if (!supportsOutline(f.abs)) continue;
      let text: string;
      try {
        text = readText(f.abs, ctx.maxFileBytes);
      } catch {
        continue;
      }
      if (!text.includes(name)) continue;
      const defs = outline(text, f.abs).filter((d) => d.name === name);
      if (!defs.length) continue;
      baseline += estimateTokens(text);
      const lines = text.split(/\r?\n/);
      for (const d of defs) {
        results.push(`${f.rel}:${d.line} (${d.kind})\n` + numbered(lines.slice(d.line - 1, d.line - 1 + n), d.line));
        if (results.length >= 10) break;
      }
      if (results.length >= 10) break;
    }
    const out = results.length ? results.join('\n\n') : `No definition of ${JSON.stringify(name)} found. Try search instead.`;
    ctx.stats.record('find_symbol', out, baseline);
    return out;
  },
};

// ------------------------------------------------------------------ tree

const treeTool: ToolDef = {
  name: 'tree',
  description: 'Compact directory tree (ignores node_modules, .git, build output and .gitignore matches). Large folders are summarised.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Default: workspace root' },
      depth: { type: 'integer', default: 3, maximum: 8 },
    },
  },
  run(args, ctx) {
    const rootAbs = safeResolve(ctx.root, str(args, 'path', false) ?? '.');
    const depth = int(args, 'depth', 3, 1, 8);
    const out: string[] = [toRel(ctx.root, rootAbs) + '/'];
    let fullEntries = 0;
    const ignored = loadGitignore(ctx.root);
    const PER_DIR = 25;
    const walk = (dir: string, level: number, indent: string) => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true }).filter(
          (e) =>
            !(e.isDirectory() && (IGNORED_DIRS.has(e.name) || (e.name.startsWith('.') && e.name !== '.github'))) &&
            !ignored(toRel(ctx.root, join(dir, e.name)), e.isDirectory()),
        );
      } catch {
        return;
      }
      entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      fullEntries += entries.length;
      const shown = entries.slice(0, PER_DIR);
      for (const e of shown) {
        if (e.isDirectory()) {
          const sub = join(dir, e.name);
          if (level < depth) {
            out.push(`${indent}${e.name}/`);
            walk(sub, level + 1, indent + '  ');
          } else {
            let n = 0;
            try {
              n = readdirSync(sub).length;
            } catch {
              /* ignore */
            }
            out.push(`${indent}${e.name}/ (${n} entries)`);
            fullEntries += n;
          }
        } else {
          let size = '';
          try {
            const b = statSync(join(dir, e.name)).size;
            size = b >= 100_000 ? ` (${Math.round(b / 1024)} KB)` : '';
          } catch {
            /* ignore */
          }
          out.push(`${indent}${e.name}${size}`);
        }
      }
      if (entries.length > PER_DIR) out.push(`${indent}... ${entries.length - PER_DIR} more`);
    };
    walk(rootAbs, 1, '  ');
    const text = out.join('\n');
    ctx.stats.record('tree', text, fullEntries * 12);
    return text;
  },
};

// ------------------------------------------------------------------ compress

const compressTool: ToolDef = {
  name: 'compress',
  description:
    'Shrink long, noisy text (test output, build logs, stack traces, CI logs) before reasoning about it: removes colours ' +
    'and progress bars, folds repeated/similar lines and library stack frames, keeps head and tail.',
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'The text to compress' },
      path: { type: 'string', description: 'Or: a log file in the workspace' },
      max_lines: { type: 'integer', default: 200, maximum: 2000 },
      mode: {
        type: 'string',
        enum: ['log', 'diff'],
        default: 'log',
        description: '"diff" for git diffs: lock, dist and minified files become one line, other hunks stay unchanged',
      },
    },
  },
  run(args, ctx) {
    const text = str(args, 'text', false) ?? readText(safeResolve(ctx.root, str(args, 'path')!), ctx.maxFileBytes);
    const mode = str(args, 'mode', false) ?? 'log';
    if (mode !== 'log' && mode !== 'diff') throw new ArgError('Argument "mode" must be "log" or "diff"');
    const r = compressText(text, { maxLines: int(args, 'max_lines', 200, 10, 2000), mode });
    const before = estimateTokens(text);
    const after = estimateTokens(r.text);
    const out = `[${r.linesBefore} -> ${r.linesAfter} lines, ~${formatTokens(before)} -> ~${formatTokens(after)} tokens]\n${r.text}`;
    ctx.stats.record('compress', out, before);
    return out;
  },
};

// ------------------------------------------------------------------ savings

const savingsTool: ToolDef = {
  name: 'savings',
  description: 'Report how many tokens mcp-skim saved in this session, per tool (estimates).',
  inputSchema: { type: 'object', properties: {} },
  run(_args, ctx) {
    return ctx.stats.report();
  },
};

export const TOOLS: readonly ToolDef[] = [
  outlineTool,
  readLinesTool,
  findSymbolTool,
  searchTool,
  treeTool,
  compressTool,
  savingsTool,
];

export { ArgError };
