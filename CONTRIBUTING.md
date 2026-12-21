# Contributing to mcp-skim

Thanks for helping agents read less! Small, focused PRs are the easiest to review.

## Setup

```sh
git clone https://github.com/z00mggwp/mcp-skim
cd mcp-skim
npm install
npm run check   # lint + typecheck + tests
npm run build
```

Try your build in a real client: `claude mcp add skim-dev -- node /path/to/mcp-skim/dist/cli.js`.

## Where things live

| File | What |
| --- | --- |
| `src/outline.ts` | per-language declaration matchers (regex, line based) |
| `src/compress.ts` | log compression rules |
| `src/tools.ts` | the MCP tools and their input schemas |
| `src/files.ts` | safe path resolution, ignored folders, glob |
| `src/server.ts` | JSON-RPC / MCP protocol and stdio transport |

## Adding a language to `outline`

1. Add a `Matcher[]` in `src/outline.ts` and map the file extensions in `BY_EXT`.
2. Add a test in `test/outline.test.ts` with a small **synthetic** snippet that covers declarations
   *and* lines that must not match (calls, control flow, comments).
3. Mention the language in the README.

## Rules of thumb

- Zero runtime dependencies.
- Tools stay **read-only** and inside the workspace.
- Every change in output should come with a test. Do not paste private code into tests or issues.
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:` …) and add
  a line to `CHANGELOG.md` under *Unreleased*.

By contributing you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
