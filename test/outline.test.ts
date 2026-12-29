import { describe, expect, it } from 'vitest';
import { formatOutline, outline } from '../src/outline.js';

const names = (src: string, path: string) => outline(src, path).map((i) => `${i.kind}:${i.name}`);

describe('component scripts', () => {
  it('keeps Vue script setup declarations at their original lines', () => {
    const source = [
      '<template>',
      'function example() {}',
      '</template>',
      '<script setup',
      '  lang="ts">',
      'interface Props { title: string }',
      'const save = () => {};',
      '</script>',
      '<style>',
      'class Fake {}',
      '</style>',
    ].join('\r\n');
    expect(outline(source, 'Form.vue').map(({ name, line }) => [name, line])).toEqual([
      ['Props', 6], ['save', 7],
    ]);
  });

  it('finds Svelte module and instance scripts, ignoring commented scripts', () => {
    const source = [
      '<!-- <script>',
      'function hidden() {}',
      '</script> -->',
      '<script module>export function shared() {}</script>',
      '<script>',
      'function local() {}',
      '</script>',
      'function notCode() {}',
    ].join('\n');
    expect(outline(source, 'Card.svelte').map(({ name, line }) => [name, line])).toEqual([
      ['shared', 4], ['local', 6],
    ]);
  });

  it('keeps adjacent script blocks independent on the same line', () => {
    const source = '<script>function a() {}</script><script setup>function b() {}</script>';
    expect(outline(source, 'Card.vue').map(({ name, line }) => [name, line])).toEqual([
      ['a', 1], ['b', 1],
    ]);
  });

  it('returns no symbols for template-only components', () => {
    expect(outline('<pre>\nclass Example {}\n</pre>', 'Demo.vue')).toEqual([]);
  });
});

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
      'const:s',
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

  it('finds Ruby declarations and skips calls, blocks and comments', () => {
    const ruby = [
      'module Catalog',
      '  class Item < Record',
      '    def self.build(name)',
      '      new(name)',
      '    end',
      '    def ready? = true',
      '    def save!; end',
      '    def name=(value); end',
      '    items.each do |item|',
      '      item.save! if item.ready?',
      '    end',
      '    # def old_method',
      '=begin',
      'def hidden',
      '=end',
      '  end',
      'end',
    ].join('\n');
    expect(names(ruby, 'item.rb')).toEqual([
      'module:Catalog', 'class:Item', 'method:build', 'method:ready?', 'method:save!', 'method:name=',
    ]);
    expect(outline(ruby, 'item.rb')[2]).toMatchObject({ line: 3, depth: 2, signature: 'def self.build(name)' });
  });

  it('outlines Ruby methods in rake files without treating tasks as declarations', () => {
    const rake = ['task :deploy do', '  deploy', 'end', 'def deploy', 'end'].join('\n');
    expect(names(rake, 'deploy.rake')).toEqual(['method:deploy']);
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

describe('outline — declarations from real projects', () => {
  it('finds generic arrows, one-line methods, CommonJS and exported constants', () => {
    const source = [
      'export const useThing = <T,>(x: T): T => x;',
      'exports.bar = async (a) => {};',
      'module.exports.foo = function () {};',
      'export const router = createRouter({',
      '  routes: [],',
      '});',
      'class A {',
      '  private async load<K extends keyof T>(k: K): Promise<T[K]> {}',
      '  get size(): number { return 1; }',
      '  run() {',
      '    register(() => {});',
      '    expect(x).toEqual({ a: 1 });',
      '  }',
      '}',
    ].join('\n');
    expect(names(source, 'a.ts')).toEqual([
      'function:useThing', 'function:bar', 'function:foo', 'const:router',
      'class:A', 'method:load', 'method:size', 'method:run',
    ]);
  });

  it('finds Java and C# members with generic return types and expression bodies', () => {
    const source = [
      'public final class Repo<T> {',
      '    public Map<String, List<T>> findAll(int limit) throws IOException {',
      '    protected override async Task<List<int>> LoadAsync<T>(T x) => null;',
      '    public static <T> List<T> of(T item) {',
      '    public int size() { return 0; }',
      '    private static readonly Cache cache = Make(1);',
      '}',
      'internal readonly record struct Point(int X);',
    ].join('\n');
    expect(names(source, 'Repo.java')).toEqual(['class:Repo', 'method:findAll', 'method:LoadAsync', 'method:of', 'method:size', 'class:Point']);
  });

  it('finds Go generic types, Rust macros and a heading after a byte order mark', () => {
    expect(names('type Set[T comparable] map[T]struct{}\ntype ID = string', 'a.go')).toEqual(['type:Set', 'type:ID']);
    expect(names('macro_rules! my_macro { () => {} }', 'a.rs')).toEqual(['macro:my_macro']);
    expect(names('\uFEFF# Title', 'a.md')).toEqual(['heading:Title']);
  });
});
