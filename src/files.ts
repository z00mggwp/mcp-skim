import { readdirSync, readFileSync, realpathSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache',
  'coverage', 'vendor', 'target', '__pycache__', '.venv', 'venv', '.idea', '.vscode', '.gradle', 'bin', 'obj',
]);

export const MAX_FILE_BYTES = 1_000_000;

export class PathError extends Error {}

/** Resolves `p` inside `root`; refuses anything outside it (including via symlinks). */
export function safeResolve(root: string, p: string): string {
  const realRoot = realpathSync(root);
  const abs = resolve(realRoot, p || '.');
  let real: string;
  try {
    real = realpathSync(abs);
  } catch {
    throw new PathError(`Not found: ${p}`);
  }
  const rel = relative(realRoot, real);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new PathError(`Path is outside the workspace: ${p}`);
  return real;
}

export function toRel(root: string, abs: string): string {
  const r = relative(realpathSync(root), abs);
  return (r === '' ? '.' : r).split(sep).join('/');
}

export function isBinary(abs: string): boolean {
  const fd = openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(8000);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).includes(0);
  } finally {
    closeSync(fd);
  }
}

export function readText(abs: string, maxFileBytes = MAX_FILE_BYTES * 5): string {
  const st = statSync(abs);
  if (!st.isFile()) throw new PathError('Not a file');
  if (st.size > maxFileBytes) throw new PathError(`File too large (${st.size} bytes)`);
  if (isBinary(abs)) throw new PathError('Binary file');
  return readFileSync(abs, 'utf8');
}

/** Minimal glob: `*`, `**`, `?`, `{a,b}`. Matched against the workspace-relative path with `/`. */
export function globToRegExp(glob: string, anchored = glob.includes('/')): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
        i += glob[i + 2] === '/' ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '[' && glob.indexOf(']', i + 2) !== -1) {
      // Character class, as in the `[Bb]in/` of Visual Studio's .gitignore
      const end = glob.indexOf(']', i + 2);
      const body = glob.slice(i + 1, end);
      const negated = body.startsWith('!');
      re += `[${negated ? '^/' : ''}${(negated ? body.slice(1) : body).replace(/[\\^[]/g, '\\$&')}]`;
      i = end;
    } else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end === -1) re += '\\{';
      else {
        re += '(?:' + glob.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|') + ')';
        i = end;
      }
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  // A glob without a slash matches the file name anywhere: `*.ts`
  return new RegExp(anchored ? `^${re}$` : `(?:^|/)${re}$`);
}

export type IgnoreFilter = (rel: string, isDir: boolean) => boolean;

/**
 * Rules of every `.gitignore` from the workspace root down to the folder of the path asked about.
 * A deeper file wins over a higher one and, inside a file, the last matching rule wins, as in git.
 */
export function loadGitignore(root: string): IgnoreFilter {
  const perFolder = new Map<string, IgnoreRule[]>();
  const rulesIn = (folder: string) => {
    let rules = perFolder.get(folder);
    if (!rules) perFolder.set(folder, (rules = readRules(join(root, folder, '.gitignore'))));
    return rules;
  };
  return (rel, isDir) => {
    const parts = rel.split('/');
    let ignored = false;
    for (let depth = 0; depth < parts.length; depth++) {
      const below = parts.slice(depth).join('/');
      for (const r of rulesIn(parts.slice(0, depth).join('/'))) {
        if ((isDir || !r.dirOnly) && r.re.test(below)) ignored = !r.negated;
      }
    }
    return ignored;
  };
}

interface IgnoreRule {
  re: RegExp;
  negated: boolean;
  dirOnly: boolean;
}

function readRules(file: string): IgnoreRule[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const rules: IgnoreRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trimEnd();
    if (line === '' || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    if (negated) line = line.slice(1);
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.slice(0, -1);
    // A slash at the start or in the middle ties the pattern to the root.
    const anchored = line.includes('/');
    if (line.startsWith('/')) line = line.slice(1);
    if (line === '') continue;
    rules.push({ re: globToRegExp(line, anchored), negated, dirOnly });
  }
  return rules;
}

export interface WalkOptions {
  glob?: string;
  maxFiles?: number;
  maxFileBytes?: number;
}

/** Yields workspace-relative file paths, skipping ignored dirs, `.gitignore` matches, dotfiles dirs and big/binary files. */
export function* walkFiles(root: string, start: string, opts: WalkOptions = {}): Generator<{ abs: string; rel: string }> {
  const re = opts.glob ? globToRegExp(opts.glob) : undefined;
  const max = opts.maxFiles ?? 20_000;
  let count = 0;
  const startAbs = safeResolve(root, start);
  const stack = [startAbs];
  const st0 = statSync(startAbs);
  if (st0.isFile()) {
    if (opts.maxFileBytes !== undefined && st0.size > opts.maxFileBytes) return;
    yield { abs: startAbs, rel: toRel(root, startAbs) };
    return;
  }
  const ignored = loadGitignore(root);
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? 1 : -1)); // reversed: stack pops alphabetically
    for (const e of entries) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) {
        if (IGNORED_DIRS.has(e.name) || (e.name.startsWith('.') && e.name !== '.github')) continue;
        if (ignored(toRel(root, abs), true)) continue;
        stack.push(abs);
      } else if (e.isFile()) {
        const rel = toRel(root, abs);
        if (ignored(rel, false) || (re && !re.test(rel))) continue;
        try {
          if (statSync(abs).size > (opts.maxFileBytes ?? MAX_FILE_BYTES)) continue;
        } catch {
          continue;
        }
        yield { abs, rel };
        if (++count >= max) return;
      }
    }
  }
}
