import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { compressText, createServer } from '../src/index.js';
import { globToRegExp } from '../src/files.js';

let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'skim-ignore-'));
  mkdirSync(join(root, 'generated'));
  mkdirSync(join(root, 'src', 'generated'), { recursive: true });
  writeFileSync(join(root, '.gitignore'), '# comment\n/generated/\n*.log\n!keep.log\n');
  for (const f of ['generated/a.ts', 'src/generated/b.ts', 'src/debug.log', 'src/keep.log']) {
    writeFileSync(join(root, f), 'needle\n');
  }
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const res = await createServer({ root }).handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  return (res as { result: { content: { text: string }[] } }).result.content[0]!.text;
}

it('search skips .gitignore matches, honouring anchors and negation', async () => {
  const out = await call('search', { pattern: 'needle' });
  expect(out).toContain('src/generated/b.ts');
  expect(out).toContain('src/keep.log');
  expect(out).not.toMatch(/^generated\/a\.ts/m);
  expect(out).not.toContain('debug.log');
});

it('honours a .gitignore in a subfolder, only below that folder', async () => {
  mkdirSync(join(root, 'pkg', 'out-data'), { recursive: true });
  writeFileSync(join(root, 'pkg', '.gitignore'), '/out-data/\n!debug.log\n');
  writeFileSync(join(root, 'pkg', 'out-data', 'c.ts'), 'needle\n');
  writeFileSync(join(root, 'pkg', 'debug.log'), 'needle\n');
  const out = await call('search', { pattern: 'needle' });
  expect(out).not.toContain('out-data');
  expect(out).toContain('pkg/debug.log');
  expect(out).not.toContain('src/debug.log');
  rmSync(join(root, 'pkg'), { recursive: true });
});

it('tree skips .gitignore matches', async () => {
  const out = await call('tree', {});
  expect(out).not.toContain('debug.log');
  expect(out).not.toContain('a.ts');
  expect(out).toContain('b.ts');
});

it('still searches an ignored folder that is asked for by name', async () => {
  expect(await call('search', { pattern: 'needle', path: 'generated' })).toContain('generated/a.ts');
});

it('diff mode collapses lock files and leaves other hunks alone', () => {
  const file = (name: string, body: string[]) => [`diff --git a/${name} b/${name}`, `--- a/${name}`, `+++ b/${name}`, '@@ -1 +1,2 @@', ...body];
  const diff = [...file('package-lock.json', ['-old', '+new', '+more']), ...file('src/a.ts', ['+x = 1;', '+x = 1;'])].join('\n');
  const out = compressText(diff, { mode: 'diff' }).text;
  expect(out).toContain('package-lock.json: +2 -1 (collapsed)');
  expect(out).not.toContain('+more');
  expect(out).toContain('+x = 1;\n+x = 1;');
});

it('understands bracket patterns such as [Bb]in', () => {
  expect(globToRegExp('[Bb]in', false).test('src/Bin')).toBe(true);
  expect(globToRegExp('[Bb]in', false).test('tin')).toBe(false);
  expect(globToRegExp('a[!0-9].tmp', false).test('ax.tmp')).toBe(true);
  expect(globToRegExp('a[!0-9].tmp', false).test('a1.tmp')).toBe(false);
});
