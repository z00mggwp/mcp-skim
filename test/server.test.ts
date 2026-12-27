import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, serveStdio, type SkimServer } from '../src/index.js';
import { safeResolve, toRel } from '../src/files.js';

it('applies the configured file size limit to scans and direct reads', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skim-size-'));
  try {
    writeFileSync(join(dir, 'small.ts'), 'needle'.padEnd(1000));
    writeFileSync(join(dir, 'large.ts'), 'needle'.padEnd(1001));
    const limited = createServer({ root: dir, maxFileBytes: 1000 });
    const run = (name: string, args: Record<string, unknown>) =>
      limited.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    const matches = JSON.stringify(await run('search', { pattern: 'needle' }));
    expect(matches).toContain('small.ts');
    expect(matches).not.toContain('large.ts');
    expect(JSON.stringify(await run('outline', { path: 'large.ts' }))).toContain('File too large');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

let root: string;
let server: SkimServer;
let nextId = 1;

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = (await server.handle({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } })) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { text: res.result.content[0]!.text, isError: res.result.isError === true };
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'mcp-skim-'));
  mkdirSync(join(root, 'src', 'lib'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true });
  const body = Array.from({ length: 300 }, (_, i) => `  // filler line ${i}`).join('\n');
  writeFileSync(
    join(root, 'src', 'service.ts'),
    `export class Billing {\n  charge(amount: number) {\n    return amount * 2;\n  }\n${body}\n}\nexport function parseConfig(raw: string) {\n  return JSON.parse(raw);\n}\n`,
  );
  writeFileSync(join(root, 'src', 'lib', 'util.ts'), 'export const TODO_MARKER = 1; // TODO: remove\n');
  writeFileSync(join(root, 'node_modules', 'dep', 'index.js'), 'TODO in a dependency\nfunction parseConfig() {}\n');
  writeFileSync(join(root, 'README.md'), '# Demo\n## Usage\n');
  writeFileSync(join(root, 'image.bin'), Buffer.from([1, 2, 0, 3]));
  server = createServer({ root });
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('workspace paths', () => {
  it('round-trips native absolute paths to relative paths with forward slashes', () => {
    const file = realpathSync(join(root, 'src', 'lib', 'util.ts'));
    expect(safeResolve(root, file)).toBe(file);
    expect(toRel(root, file)).toBe('src/lib/util.ts');
    expect(toRel(root, safeResolve(root, '.'))).toBe('.');
  });

  it.runIf(process.platform === 'win32')('accepts backslashes, mixed separators and drive-qualified input', async () => {
    const file = realpathSync(join(root, 'src', 'lib', 'util.ts'));
    const drivePath = file.replace(/^[A-Z]:/i, (drive) => drive.toLowerCase());
    for (const path of ['src\\lib\\util.ts', 'src\\lib/util.ts', drivePath]) {
      const resolved = safeResolve(root, path);
      expect(toRel(root, resolved)).toBe('src/lib/util.ts');
      const result = await call('read_lines', { path, start: 1 });
      expect(result.isError).toBe(false);
      expect(result.text).toMatch(/^src\/lib\/util\.ts lines 1-/);
    }
  });

  it('uses the same relative path in folder outlines, search results and symbol locations', async () => {
    const folder = await call('outline', { path: join('src', 'lib') });
    expect(folder.text).toMatch(/^src\/lib: 1 source file/);
    expect(folder.text).toContain('src/lib/util.ts');
    expect((await call('search', { pattern: 'TODO_MARKER' })).text).toContain('src/lib/util.ts\n');
    expect((await call('find_symbol', { name: 'TODO_MARKER' })).text).toContain('src/lib/util.ts:1');
  });
});

describe('outline of a folder', () => {
  it('maps every source file to its top-level declarations', async () => {
    const { text, isError } = await call('outline', { path: '.' });
    expect(isError).toBe(false);
    expect(text).toContain('3 source files');
    expect(text).toMatch(/src\/service\.ts {2}Billing:1, parseConfig:\d+/);
    expect(text).toContain('README.md  Demo:1');
    expect(text).not.toContain('charge');
    expect(text).not.toContain('node_modules');
  });

  it('refuses a folder outside the workspace', async () => {
    expect((await call('outline', { path: '..' })).isError).toBe(true);
  });
});

describe('MCP protocol', () => {
  it('initialize negotiates the protocol version', async () => {
    const res = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })) as {
      result: { protocolVersion: string; capabilities: object; serverInfo: { name: string } };
    };
    expect(res.result.protocolVersion).toBe('2025-06-18');
    expect(res.result.serverInfo.name).toBe('mcp-skim');
    expect(res.result.capabilities).toHaveProperty('tools');

    const unknown = (await server.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })) as {
      result: { protocolVersion: string };
    };
    expect(unknown.result.protocolVersion).toBe('2025-11-25');
  });

  it('ignores notifications and rejects unknown methods', async () => {
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
    expect(await server.handle({ jsonrpc: '2.0', id: 3, method: 'nope' })).toMatchObject({ error: { code: -32601 } });
    expect(await server.handle({ jsonrpc: '2.0', id: 4, method: 'ping' })).toMatchObject({ result: {} });
  });

  it('lists read-only tools with schemas', async () => {
    const res = (await server.handle({ jsonrpc: '2.0', id: 5, method: 'tools/list' })) as {
      result: { tools: { name: string; inputSchema: object; annotations: { readOnlyHint: boolean } }[] };
    };
    expect(res.result.tools.map((t) => t.name)).toEqual(['outline', 'read_lines', 'find_symbol', 'search', 'tree', 'compress', 'savings']);
    expect(res.result.tools.every((t) => t.annotations.readOnlyHint && t.inputSchema)).toBe(true);
  });

  it('can expose a subset of tools', async () => {
    const s = createServer({ root, tools: ['outline'] });
    const res = (await s.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as { result: { tools: unknown[] } };
    expect(res.result.tools).toHaveLength(1);
  });

  it('speaks newline-delimited JSON over stdio', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    serveStdio({ root }, input, output);
    const lines: string[] = [];
    output.on('data', (d: Buffer) => lines.push(...d.toString().split('\n').filter(Boolean)));
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.write('not json\n');
    await new Promise((r) => setTimeout(r, 50));
    expect(JSON.parse(lines[0]!)).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    expect(JSON.parse(lines[1]!).error.code).toBe(-32700);
  });
});

describe('tools', () => {
  it('outline returns structure much smaller than the file', async () => {
    const { text } = await call('outline', { path: 'src/service.ts' });
    expect(text).toContain('src/service.ts');
    expect(text).toContain('1  export class Billing');
    expect(text).toContain('charge(amount: number)');
    expect(text).toContain('export function parseConfig(raw: string)');
    expect(text).not.toContain('filler');
  });

  it('read_lines returns a numbered range', async () => {
    const { text } = await call('read_lines', { path: 'src/service.ts', start: 2, end: 3 });
    expect(text).toBe('src/service.ts lines 2-3 of 309\n2    charge(amount: number) {\n3      return amount * 2;');
  });

  it('find_symbol returns only the definition and skips node_modules', async () => {
    const { text } = await call('find_symbol', { name: 'parseConfig', lines: 3 });
    expect(text).toMatch(/^src\/service\.ts:\d+ \(function\)/);
    expect(text).toContain('JSON.parse(raw)');
    expect(text).not.toContain('node_modules');
  });

  it('search is compact, grouped and ignores node_modules and binaries', async () => {
    const { text } = await call('search', { pattern: 'todo' });
    expect(text).toBe('1 match in 1 file\nsrc/lib/util.ts\n  1: export const TODO_MARKER = 1; // TODO: remove');
  });

  it('search supports glob, regex and reports no matches', async () => {
    expect((await call('search', { pattern: '^## ', regex: true, glob: '*.md' })).text).toContain('README.md\n  2: ## Usage');
    expect((await call('search', { pattern: 'zzzz-nothing' })).text).toBe('No matches for "zzzz-nothing".');
    expect((await call('search', { pattern: '(', regex: true })).isError).toBe(true);
  });

  it('tree hides ignored folders', async () => {
    const { text } = await call('tree');
    expect(text).toContain('src/');
    expect(text).toContain('service.ts');
    expect(text).not.toContain('node_modules');
  });

  it('compress accepts text', async () => {
    const { text } = await call('compress', { text: Array(40).fill('same line').join('\n') });
    expect(text).toContain('same line  (x40)');
    expect(text).toMatch(/^\[40 -> 1 lines/);
  });

  it('refuses paths outside the workspace', async () => {
    const r = await call('outline', { path: '../../etc/passwd' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/outside the workspace|Not found/);
  });

  it('reports argument errors as tool errors', async () => {
    expect(await call('read_lines', {})).toEqual({ text: 'Missing required argument "path"', isError: true });
    expect((await call('outline', { path: 'image.bin' })).text).toBe('Binary file');
  });

  it('savings reports totals', async () => {
    const { text } = await call('savings');
    expect(text).toContain('TOTAL');
    expect(text).toMatch(/outline\s+calls=/);
  });
});
