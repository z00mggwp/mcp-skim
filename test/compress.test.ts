import { describe, expect, it } from 'vitest';
import { compressText } from '../src/compress.js';

describe('compressText', () => {
  it('strips ANSI colours and progress-bar redraws', () => {
    const r = compressText('\x1b[32m✓ ok\x1b[0m\nDownloading 10%\rDownloading 50%\rDownloading 100%');
    expect(r.text).toBe('✓ ok\nDownloading 100%');
  });

  it('collapses identical consecutive lines', () => {
    const r = compressText(['start', ...Array(50).fill('retrying...'), 'end'].join('\n'));
    expect(r.text).toBe('start\nretrying...  (x50)\nend');
  });

  it('folds near-identical lines keeping first and last', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `[2026-01-01 10:00:${String(i % 60).padStart(2, '0')}] GET /api/items/${i} 200 ${i * 3}ms`);
    const r = compressText(['boot', ...lines, 'ERROR: database timeout'].join('\n'));
    expect(r.text.split('\n')).toEqual(['boot', lines[0], '... 98 similar lines', lines[99], 'ERROR: database timeout']);
  });

  it('keeps every error when a few differ only by position', () => {
    const errors = [12, 40, 77, 90, 131].map((n) => `src/app.ts(${n},5): error TS2304: Cannot find name 'x'.`);
    expect(compressText(errors.join('\n')).text).toBe(errors.join('\n'));
  });

  it('still folds a flood of similar errors, keeping the first twenty and the last', () => {
    const errors = Array.from({ length: 100 }, (_, i) => `ERROR: request ${i} timed out`);
    expect(compressText(errors.join('\n')).text.split('\n')).toEqual([...errors.slice(0, 20), '... 79 similar lines', errors[99]]);
  });

  it('keeps the error and app frames, folds library frames', () => {
    const trace = [
      'TypeError: Cannot read properties of undefined',
      '    at handler (/app/src/routes/user.ts:42:10)',
      '    at Layer.handle (/app/node_modules/express/lib/router/layer.js:95:5)',
      '    at next (/app/node_modules/express/lib/router/route.js:149:13)',
      '    at Route.dispatch (/app/node_modules/express/lib/router/route.js:119:3)',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)',
    ].join('\n');
    const r = compressText(trace);
    expect(r.text).toBe(
      'TypeError: Cannot read properties of undefined\n    at handler (/app/src/routes/user.ts:42:10)\n    ... 4 library frames',
    );
  });

  it('keeps head and tail of very long output', () => {
    const input = Array.from({ length: 1000 }, (_, i) => `line ${i} ${'x'.repeat(i % 7)}${i % 2 ? 'a' : 'b'}${'-'.repeat(i % 5)}`).join('\n');
    const r = compressText(input, { maxLines: 50 });
    const out = r.text.split('\n');
    expect(out.length).toBeLessThanOrEqual(51);
    expect(r.text).toContain('lines omitted');
    expect(out.at(-1)).toContain('line 999');
  });

  it('truncates very long lines and collapses blank runs', () => {
    const r = compressText(`a\n\n\n\n${'z'.repeat(1000)}`, { maxLineLength: 10 });
    expect(r.text).toBe('a\n\nzzzzzzzzzz... (+990 chars)');
  });

  it('leaves short clean text unchanged', () => {
    const t = 'All 12 tests passed.\nDone in 1.2s';
    expect(compressText(t).text).toBe(t);
  });
});

describe('library stack frames', () => {
  it('folds Python library frames and keeps the frames of your code', () => {
    const trace = [
      'Traceback (most recent call last):',
      '  File "/app/main.py", line 3, in <module>',
      '    run()',
      '  File "/usr/lib/python3.12/site-packages/lib/a.py", line 10, in run',
      '    return go()',
      '           ^^^^',
      '  File "C:\\Py\\Lib\\site-packages\\lib\\b.py", line 20, in go',
      '    raise ValueError("boom")',
      'ValueError: boom',
    ].join('\n');
    expect(compressText(trace).text.split('\n')).toEqual([
      'Traceback (most recent call last):',
      '  File "/app/main.py", line 3, in <module>',
      '    run()',
      '  ... 2 library frames',
      'ValueError: boom',
    ]);
  });

  it('folds JDK and framework frames', () => {
    const trace = [
      'java.lang.IllegalStateException: boom',
      '\tat com.example.Billing.charge(Billing.java:12)',
      '\tat java.base/jdk.internal.reflect.Method.invoke(Method.java:580)',
      '\tat org.junit.platform.engine.Runner.run(Runner.java:9)',
      '\tat org.springframework.web.Servlet.doGet(Servlet.java:4)',
    ].join('\n');
    const text = compressText(trace).text;
    expect(text).toContain('com.example.Billing.charge');
    expect(text).toContain('... 3 library frames');
  });
});
