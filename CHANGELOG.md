# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- `compress` no longer folds a handful of errors that differ only by line number; up to twenty are kept before folding.

### Added

- Ruby classes, modules and methods in `.rb` and `.rake` files for `outline` and `find_symbol`.
- Tests for Windows drive letters, mixed path separators and consistent workspace-relative paths in tool output.

## [0.2.0] - 2026-12-27

### Fixed

- `outline` and `find_symbol` no longer miss generic arrow functions, one-line methods, CommonJS exports,
  exported constants, Java/C# methods with generic return types, C# `record struct`, Go generic types and Rust macros.
- A misspelt `--tools` name or unknown option is reported at startup instead of leaving no tools.
- Ignore template and style declarations when outlining Vue and Svelte components.

### Added

- Globs and `.gitignore` rules understand brackets, such as `[Bb]in/`.
- `compress` also folds library stack frames of Python and Java tracebacks.
- `outline` on a folder returns a map: the top-level declarations of every source file.
- `search`, `find_symbol` and `tree` skip what the `.gitignore` files of the workspace exclude.
- `compress` has a `diff` mode that collapses lock, dist and minified files.
- Set a file size limit for scans and direct reads with `--max-file-size <KB>` or `MCP_SKIM_MAX_FILE_KB`.

## [0.1.0] - 2026-12-21

### Added

- MCP server over stdio (protocol versions 2024-11-05 to 2025-11-25), zero dependencies.
- Tools: `outline`, `read_lines`, `find_symbol`, `search`, `tree`, `compress`, `savings`.
- Outline support for JS/TS, Python, Go, Rust, Java, Kotlin, C#, PHP, Swift, Scala, Dart and Markdown.
- Workspace confinement (including symlinks), ignored folders, binary and large-file skipping.
- `--tools` flag to expose a subset of tools; library API (`createServer`, `outline`, `compressText`).

[Unreleased]: https://github.com/z00mggwp/mcp-skim/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/z00mggwp/mcp-skim/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/z00mggwp/mcp-skim/releases/tag/v0.1.0
