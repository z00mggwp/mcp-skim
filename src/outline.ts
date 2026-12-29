export interface OutlineItem {
  /** 1-based line number. */
  line: number;
  kind: string;
  name: string;
  /** Nesting level guessed from indentation (0 = top level). */
  depth: number;
  /** The declaration line, trimmed and shortened. */
  signature: string;
}

type Matcher = { kind: string; re: RegExp; nameGroup?: number };

const ID = String.raw`[A-Za-z_$][\w$]*`;
const JS_METHOD_SKIP = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with', 'else', 'do', 'try']);

const JS: Matcher[] = [
  { kind: 'class', re: new RegExp(String.raw`^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+(${ID})`) },
  { kind: 'function', re: new RegExp(String.raw`^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*(${ID})`) },
  {
    kind: 'function',
    re: new RegExp(String.raw`^\s*(?:export\s+)?(?:const|let|var)\s+(${ID})\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|(?:<.*?>\s*)?(?:\([^)]*\)|${ID})\s*(?::\s*[^=]+)?=>)`),
  },
  {
    kind: 'function',
    re: new RegExp(String.raw`^(?:module\.)?exports\.(${ID})\s*=\s*(?:async\s+)?(?:function\b|(?:\([^)]*\)|${ID})\s*=>)`),
  },
  // Any other exported constant: a router, a store, a schema, a wrapped component
  { kind: 'const', re: new RegExp(String.raw`^\s*export\s+(?:const|let|var)\s+(${ID})`) },
  { kind: 'interface', re: new RegExp(String.raw`^\s*(?:export\s+)?(?:declare\s+)?interface\s+(${ID})`) },
  { kind: 'type', re: new RegExp(String.raw`^\s*(?:export\s+)?(?:declare\s+)?type\s+(${ID})\s*(?:<[^=]*>)?\s*=`) },
  { kind: 'enum', re: new RegExp(String.raw`^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+(${ID})`) },
  // Object-literal property holding a function: `union: <T>(a: T) => ...`, `run: async function () {`
  {
    kind: 'method',
    re: new RegExp(String.raw`^\s+(${ID})\s*:\s*(?:async\s+)?(?:function\b|(?:<.*?>\s*)?\([^;]*\)\s*(?::\s*[^;]+?)?=>|${ID}\s*=>)(?!.*;\s*$)`),
  },
  {
    kind: 'method',
    re: new RegExp(String.raw`^\s+(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\s+)*\*?(${ID}|#${ID})\s*(?:<.*>)?\s*(?:\([^)]*\)?\s*(?::\s*[^{;]+)?\{\s*$|\([^()]*\)\s*(?::\s*[^{;=]+)?\{.*\}\s*$)`),
  },
];

const PY: Matcher[] = [
  { kind: 'class', re: /^\s*class\s+(\w+)/ },
  { kind: 'function', re: /^\s*(?:async\s+)?def\s+(\w+)/ },
];

const RUBY: Matcher[] = [
  { kind: 'class', re: /^\s*class\s+([A-Z]\w*(?:::[A-Z]\w*)*)/ },
  { kind: 'module', re: /^\s*module\s+([A-Z]\w*(?:::[A-Z]\w*)*)/ },
  { kind: 'method', re: /^\s*def\s+(?:self\.)?([A-Za-z_]\w*[!?=]?)(?=[\s(;#]|$)/ },
];

const GO: Matcher[] = [
  { kind: 'function', re: /^func\s+(?:\([^)]*\)\s*)?(\w+)/ },
  { kind: 'type', re: /^type\s+(\w+)(?:\[.*?\])?[\s=]/ },
];

const RUST: Matcher[] = [
  { kind: 'macro', re: /^\s*macro_rules!\s+(\w+)/ },
  { kind: 'function', re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+(\w+)/ },
  { kind: 'struct', re: /^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+(\w+)/ },
  { kind: 'enum', re: /^\s*(?:pub(?:\([^)]*\))?\s+)?enum\s+(\w+)/ },
  { kind: 'trait', re: /^\s*(?:pub(?:\([^)]*\))?\s+)?trait\s+(\w+)/ },
  { kind: 'impl', re: /^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>, ]+\s+for\s+)?([\w:]+)/ },
];

// A type as Java or C# writes it: `int`, `String[]`, `Map<String, List<T>>`, `Task<int>?`
const C_TYPE = String.raw`[\w.?]+(?:<[^()=;{}]*>)?[\[\]?*]*`;

const C_LIKE: Matcher[] = [
  {
    kind: 'class',
    re: /^\s*(?:(?:public|private|protected|internal|static|abstract|final|sealed|partial|open|data|readonly|ref)\s+)*(?:class|interface|enum|record(?:\s+(?:struct|class))?|struct|object|trait)\s+(\w+)/,
  },
  {
    kind: 'method',
    // Ends in a body or a parameter list that goes on, or is an `=>` one-liner; a plain `...;` is not a declaration.
    re: new RegExp(
      String.raw`^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|async|synchronized|suspend|fun|function)\s+)+(?:<[^()=;{}]*>\s+)?(?:${C_TYPE}\s+)?(\w+)\s*(?:<[^()=;{}]*>)?\s*\((?:[^;]*$|[^;{]*\)\s*=>|[^;{=]*\)[^;{=]*\{.*\}\s*$)`,
    ),
  },
];

const MD: Matcher[] = [{ kind: 'heading', re: /^(#{1,6})\s+(.+?)\s*#*\s*$/, nameGroup: 2 }];

const BY_EXT: Record<string, Matcher[]> = {
  js: JS, jsx: JS, mjs: JS, cjs: JS, ts: JS, tsx: JS, mts: JS, cts: JS, vue: JS, svelte: JS,
  py: PY, pyi: PY,
  rb: RUBY, rake: RUBY,
  go: GO,
  rs: RUST,
  java: C_LIKE, kt: C_LIKE, kts: C_LIKE, cs: C_LIKE, php: C_LIKE, swift: C_LIKE, scala: C_LIKE, dart: C_LIKE,
  md: MD, mdx: MD,
};

export function supportsOutline(path: string): boolean {
  return extOf(path) in BY_EXT;
}

function extOf(path: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(path);
  return m ? m[1]!.toLowerCase() : '';
}

/** Match each script independently, keeping symbol locations relative to the component. */
function outlineComponent(source: string): OutlineItem[] {
  const start = /<!--[\s\S]*?-->|<script(?=[\s>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const end = /<\/script\s*>/gi;
  let cursor = 0;
  let offset = 0;
  const items: OutlineItem[] = [];
  for (let tag = start.exec(source); tag; tag = start.exec(source)) {
    if (tag[0].startsWith('<!--') || tag[0].endsWith('/>')) continue;
    for (; cursor < start.lastIndex; cursor++) {
      if (source[cursor] === '\n') offset++;
    }
    end.lastIndex = start.lastIndex;
    const close = end.exec(source);
    const body = source.slice(start.lastIndex, close?.index);
    for (const item of outlineLines(body, JS, offset)) items.push(item);
    if (!close) break;
    start.lastIndex = end.lastIndex;
  }
  return items;
}

/** Extracts declarations (classes, functions, methods, types, headings) from source text. */
export function outline(source: string, path: string): OutlineItem[] {
  const ext = extOf(path);
  const matchers = BY_EXT[ext];
  if (!matchers) return [];
  if (ext === 'vue' || ext === 'svelte') return outlineComponent(source);
  return outlineLines(source, matchers, 0);
}

function outlineLines(source: string, matchers: Matcher[], offset: number): OutlineItem[] {
  const isMd = matchers === MD;
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const items: OutlineItem[] = [];
  let inFence = false;
  let inBlockComment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (isMd) {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (inFence) continue;
    } else if (matchers === RUBY) {
      // Ruby block comment markers start in column one.
      if (/^=begin(?:\s|$)/.test(line)) inBlockComment = true;
      if (inBlockComment) {
        if (/^=end(?:\s|$)/.test(line)) inBlockComment = false;
        continue;
      }
    } else {
      const t = line.trim();
      if (inBlockComment) {
        if (t.includes('*/')) inBlockComment = false;
        continue;
      }
      if (t.startsWith('/*') && !t.includes('*/')) {
        inBlockComment = true;
        continue;
      }
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('#!')) continue;
    }
    for (const m of matchers) {
      const r = m.re.exec(line);
      if (!r) continue;
      const name = r[m.nameGroup ?? 1]!;
      if (m.kind === 'method' && JS_METHOD_SKIP.has(name)) continue;
      const depth = isMd ? r[1]!.length - 1 : Math.min(6, Math.floor((/^\s*/.exec(line)![0].replace(/\t/g, '  ').length) / 2));
      const sig = line.trim().replace(/\s*\{\s*$/, '');
      items.push({ line: offset + i + 1, kind: m.kind, name, depth, signature: sig.length > 140 ? sig.slice(0, 137) + '...' : sig });
      break;
    }
  }
  return items;
}

export function formatOutline(items: readonly OutlineItem[]): string {
  const width = String(items.at(-1)?.line ?? 1).length;
  return items
    .map((it) => `${String(it.line).padStart(width)}  ${'  '.repeat(it.depth)}${it.signature}`)
    .join('\n');
}
