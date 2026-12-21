import { describe, expect, it } from 'vitest';
import { formatOutline, outline } from '../src/outline.js';

const names = (src: string, path: string) => outline(src, path).map((i) => `${i.kind}:${i.name}`);

describe('outline — TypeScript / JavaScript', () => {
  const ts = [
    "import x from 'y';",
    '',
    'export interface User { id: string }',
    'export type Id = string;',
    'export enum Color { Red }',
    'export const add = (a: number, b: number): number => a + b;',
    'const helper = async () => {};',
    'export default async function main() {',
    '  if (x) {',
    '  }',
    '  for (const a of b) {',
    '  }',
    '}',
    'export class UserService extends Base {',
    '  private cache = new Map();',
    '  constructor(private db: Db) {',
    '  }',
    '  async findById(id: string): Promise<User> {',
    '    return this.db.get(id);',
    '  }',
    '  static create() {',
    '  }',
    '}',
    '// function commented() {}',
    '/*',
    'function inBlockComment() {}',
    '*/',
    'function* gen() {}',
  ].join('\n');

  it('finds declarations and skips control flow and comments', () => {
    expect(names(ts, 'a.ts')).toEqual([
      'interface:User',
      'type:Id',
      'enum:Color',
      'function:add',
      'function:helper',
      'function:main',
      'class:UserService',
      'method:constructor',
      'method:findById',
      'method:create',
      'function:gen',
    ]);
  });

  it('finds functions stored in object literals and methods with nested generics', () => {
    const src = [
      'export const s = {',
      '  string: (opts?: Opts): StringSchema => new StringSchema(opts),',
      '  union: <const T extends SchemaTuple>(options: T): Schema<Infer<T[number]>> =>',
      '    new UnionSchema(options),',
      '  legacy: function (x) {',
      '  },',
      '  id: x => x,',
      '  label: "not a function",',
      '};',
      'interface Api {',
      '  handler: (req: Req) => void;',
      '}',
      'class Store {',
      '  select<K extends keyof Map<string, Array<number>>>(key: K): Value {',
      '  }',
      '}',
    ].join('\n');
    expect(names(src, 'schema.ts')).toEqual([
      'method:string',
      'method:union',
      'method:legacy',
      'method:id',
      'interface:Api',
      'class:Store',
      'method:select',
    ]);
  });

  it('reports 1-based lines and nesting', () => {
    const items = outline(ts, 'a.ts');
    const find = items.find((i) => i.name === 'findById')!;
    expect(find.line).toBe(18);
    expect(find.depth).toBe(1);
    expect(find.signature).toBe('async findById(id: string): Promise<User>');
  });

  it('formats compactly', () => {
    const text = formatOutline(outline(ts, 'a.ts'));
    expect(text).toContain('14  export class UserService extends Base');
    expect(text).toContain('18    async findById(id: string): Promise<User>');
  });
});

describe('outline — other languages', () => {
  it('python', () => {
    const py = ['class A:', '    def m(self):', '        pass', 'async def run():', '    pass'].join('\n');
    expect(names(py, 'x.py')).toEqual(['class:A', 'function:m', 'function:run']);
  });

  it('go', () => {
    const go = ['package main', 'type Server struct {}', 'func (s *Server) Start() error {', '}', 'func main() {', '}'].join('\n');
    expect(names(go, 'x.go')).toEqual(['type:Server', 'function:Start', 'function:main']);
  });

  it('rust', () => {
    const rs = ['pub struct P;', 'impl Display for P {', '    fn fmt(&self) {}', '}', 'pub async fn run() {}', 'trait T {}'].join('\n');
    expect(names(rs, 'x.rs')).toEqual(['struct:P', 'impl:P', 'function:fmt', 'function:run', 'trait:T']);
  });

  it('java / kotlin / c#', () => {
    const java = ['public class Foo {', '  public static void main(String[] args) {', '  }', '  private int bar() {', '  }', '}'].join('\n');
    expect(names(java, 'Foo.java')).toEqual(['class:Foo', 'method:main', 'method:bar']);
  });

  it('markdown headings, ignoring code fences', () => {
    const md = ['# Title', 'text', '## Install', '```sh', '# not a heading', '```', '### Deep ##'].join('\n');
    const items = outline(md, 'README.md');
    expect(items.map((i) => [i.name, i.depth])).toEqual([
      ['Title', 0],
      ['Install', 1],
      ['Deep', 2],
    ]);
  });

  it('unknown extension returns nothing', () => {
    expect(outline('function a() {}', 'x.txt')).toEqual([]);
  });
});
