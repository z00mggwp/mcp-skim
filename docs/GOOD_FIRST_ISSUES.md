# Good first issue drafts

Copy each block into a new GitHub issue with the labels shown. Keep the scope small and the
acceptance criteria concrete — that is what makes first-time contributors finish a PR.

---

## 1. Outline support for Ruby

**Labels:** `good first issue`, `enhancement`, `outline`

Add a `RUBY` matcher list in `src/outline.ts` for `class`, `module` and `def` (including `def self.x`),
map `.rb` and `.rake`, and add a test with a small synthetic file. Lines like `x.each do |a|` must not match.

## 2. Outline support for C and C++

**Labels:** `good first issue`, `enhancement`, `outline`

Match function definitions (`int main(void) {`, `static void foo(int a)` followed by `{`), `struct`,
`class`, `namespace` and `enum`. Map `.c`, `.h`, `.cc`, `.cpp`, `.hpp`. Calls (`foo(1);`), `if (...)` and
`#define` lines must not match — include them in the test.

## 3. Outline support for Elixir

**Labels:** `good first issue`, `enhancement`, `outline`

Match `defmodule`, `def`, `defp`, `defmacro`. Map `.ex` and `.exs`. Add a test.

## 4. Outline support for Lua and Zig

**Labels:** `good first issue`, `enhancement`, `outline`

Lua: `function M.name(...)`, `local function name(...)`. Zig: `pub fn name(`, `fn name(`, `const X = struct {`.
One PR per language is fine.

## 5. Svelte and Vue: outline only the `<script>` block

**Labels:** `good first issue`, `enhancement`, `outline`

`.vue` / `.svelte` files are outlined with the JS rules today, so template lines can produce noise.
Only apply the JS matchers between `<script ...>` and `</script>`, and add Vue + Svelte fixtures.

## 6. Respect `.gitignore` in `search`, `tree` and `find_symbol`

**Labels:** `help wanted`, `enhancement`

Read the root `.gitignore` (plain patterns, `dir/`, `*.ext`, `!negation` can come later) and skip matching
paths in `walkFiles()` and `tree`. Reuse `globToRegExp()` from `src/files.ts`. No dependencies.

## 7. `--max-file-size` CLI flag

**Labels:** `good first issue`, `enhancement`, `cli`

Files over 1 MB are skipped (`MAX_FILE_BYTES` in `src/files.ts`). Add a `--max-file-size <KB>` flag
(and `MCP_SKIM_MAX_FILE_KB` env var), document it in the README and `--help`, and add a test.

## 8. `compress` preset for `git diff` output

**Labels:** `enhancement`, `compress`

Large diffs are full of lock-file and generated-file hunks. Add a `mode: "diff"` option to `compress` that
summarises hunks of lock files / `dist/` / minified files as `package-lock.json: +1204 −987 (collapsed)`
and keeps the rest unchanged. Include a synthetic diff fixture.

## 9. Windows path tests

**Labels:** `good first issue`, `tests`, `windows`

Add tests for `safeResolve()` / `toRel()` with backslash paths, drive letters and mixed separators, and
check that tool output always uses `/`. CI already runs on `windows-latest`.

## 10. Real-world log fixtures for `compress`

**Labels:** `good first issue`, `tests`, `help wanted`, `compress`

Add **synthetic** but realistic logs under `test/fixtures/logs/` (Jest, pytest, cargo test, Gradle, Docker
build, GitHub Actions) and assert that the error lines survive compression while the output shrinks.
One PR per log type is welcome.
