# mcp-skim

[![CI](https://github.com/z00mggwp/mcp-skim/actions/workflows/ci.yml/badge.svg)](https://github.com/z00mggwp/mcp-skim/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/mcp-skim.svg)](https://www.npmjs.com/package/mcp-skim)
![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

**A local MCP server that makes AI coding agents read less.** Cursor, VS Code
and other MCP clients burn most of their context — and your usage limits — reading whole files to find
one function, or scrolling through 2,000-line test logs. mcp-skim gives them tools to *skim* instead.

```text
> outline src/repair.ts
src/repair.ts — 459 lines, ~3.4k tokens if read whole, 24 declarations
  3  export interface RepairOptions
 35  export function repair(text: string, options?: RepairOptions): string
 40  export function repairDetailed(text: string, options: RepairOptions = {}): RepairResult
116  export function stripFences(s: string): string
...
```

The agent sees the map (~320 tokens) and then reads only lines 116–127 — not 3,400 tokens of file.

- **Read-only** and **local**: no network, no API keys, nothing leaves your machine
- **Zero dependencies**, one `npx` command, Node 18+
- Works with every MCP client over stdio

## Install

Needs Node 18 or newer. `npx -y mcp-skim` runs the latest release on npm. For changes that are not
released yet ([CHANGELOG](CHANGELOG.md)), use `github:z00mggwp/mcp-skim` in place of `mcp-skim`.
On native Windows some clients cannot start `npx` directly: use `"command": "cmd"` and put `"/c", "npx"` first in `args`.

### Any MCP client

The workspace is the current directory, or the path you pass:

```json
{
  "mcpServers": {
    "skim": { "command": "npx", "args": ["-y", "mcp-skim", "/absolute/path/to/project"] }
  }
}
```

### Cursor

`.cursor/mcp.json` in your project:

```json
{
  "mcpServers": {
    "skim": { "command": "npx", "args": ["-y", "mcp-skim"] }
  }
}
```

### VS Code

`.vscode/mcp.json`:

```json
{
  "servers": {
    "skim": { "type": "stdio", "command": "npx", "args": ["-y", "mcp-skim", "${workspaceFolder}"] }
  }
}
```

Tip: add a line to your `AGENTS.md` / Cursor rules:
*"Use the skim tools (outline, find_symbol, read_lines) before reading whole files."*

## Tools

| Tool | Use it instead of | What it returns |
| --- | --- | --- |
| `outline` | reading a whole file to understand it | classes, functions, methods, types, headings with line numbers; for a folder, a map of every source file |
| `read_lines` | reading a whole file for one part | a numbered line range (max 400 lines) |
| `find_symbol` | grep + opening every hit | just the definition of `parseConfig`, `UserService`, ... |
| `search` | `grep -rn` with huge lines and `node_modules` noise | compact matches grouped by file, long lines shortened |
| `tree` | `ls -R` / `find .` | a compact tree; ignored and huge folders summarised |
| `compress` | pasting a full test/build/CI log | the same log without colours, progress bars, repeated lines and library stack frames (Node, Python, JVM); `mode: "diff"` collapses lock and generated files in a git diff |
| `savings` | — | how many tokens were saved this session, per tool |

`outline` and `find_symbol` understand **JavaScript / TypeScript** (incl. JSX, Vue, Svelte files),
**Python, Ruby** (`.rb` and `.rake`), **Go, Rust, Java, Kotlin, C#, PHP, Swift, Scala, Dart** and **Markdown**. More languages are
[good first issues](https://github.com/z00mggwp/mcp-skim/labels/good%20first%20issue).

In Vue and Svelte components, only declarations inside `<script>` blocks are indexed.
Script setup and module blocks keep their original line numbers.

Expose only some tools with `--tools outline,read_lines,find_symbol`.

## Benchmark

Five everyday tasks on a real repository ([json-salvage](https://github.com/z00mggwp/json-salvage)),
run through the built server over stdio. "Without" is what the agent would read otherwise (the whole
file / the matching files / the full log); "with" is the tool's actual response.

| Task | Without (tokens) | With mcp-skim | Saved |
| --- | ---: | ---: | ---: |
| Understand `src/repair.ts` structure | 3,413 | 321 | 91% |
| Look at the `stripFences` function | 3,413 | 216 | 94% |
| Find where `union` is defined | 3,515 | 68 | 98% |
| Search `ParseError` across `src` | 1,639 | 260 | 84% |
| Read a verbose test run (117 tests) | 3,353 | 1,040 | 69% |
| **Total** | **15,333** | **1,905** | **88%** |

Honest caveats: this is a small benchmark run by the author, tokens are estimated at ~4 characters per
token, and real savings depend on your code and on how often the agent actually picks these tools.
Run `savings` in your own sessions to see your numbers.

## Why not just grep?

Agents already have grep and file reading. The waste is in what comes back:

- `grep -rn` returns minified bundles, lock files and `node_modules` hits, with 5,000-character lines;
  `search` skips them and shortens lines.
- To see one function, an agent usually reads the whole file. `outline` + `read_lines` or
  `find_symbol` gets the same answer for a tenth of the tokens.
- Test and build logs are mostly noise (colours, progress bars, 100 identical "PASS" lines, framework
  stack frames). `compress` keeps the errors and the shape of the output.

Fewer tokens per step means more steps before you hit a context limit or a usage limit, faster answers
and lower API bills.

## Security

- **Read-only.** No tool writes, deletes or executes anything. Every tool is marked `readOnlyHint`.
- **Workspace-confined.** All paths are resolved inside the workspace root; `..` and symlinks that point
  outside it are refused.
- Skips `node_modules`, `.git`, build output, hidden folders, binary files and files over 1 MB during scans. Direct reads default to 5 MB.
- Set a common limit for scans and reads with `mcp-skim . --max-file-size 500` or `MCP_SKIM_MAX_FILE_KB=500`. Use a positive integer in KB (1000 bytes). The flag takes precedence.
- No network access, no telemetry.

## Library use

```ts
import { createServer, outline, compressText } from 'mcp-skim';

outline(source, 'file.ts');            // [{ line, kind, name, depth, signature }]
compressText(log, { maxLines: 100 });  // { text, linesBefore, linesAfter }
const server = createServer({ root: '/repo' });
await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
```

## Contributing

New languages, smarter compression rules and real-world logs are very welcome — see
[CONTRIBUTING.md](CONTRIBUTING.md) and the [good first issues](https://github.com/z00mggwp/mcp-skim/labels/good%20first%20issue).

## Thanks

- [@jintkim12](https://github.com/jintkim12): Windows path tests
- [@yasin-git](https://github.com/yasin-git): component script outlines for Vue and Svelte, configurable file size limits
- [@Bynlk](https://github.com/Bynlk): Ruby outlines

## License

MIT
