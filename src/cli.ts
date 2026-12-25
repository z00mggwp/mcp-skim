import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { serveStdio, SERVER_NAME, SERVER_VERSION } from './server.js';
import { TOOLS } from './tools.js';

// `--tools=a,b` means the same as `--tools a,b`
const args = process.argv.slice(2).flatMap((a) => (/^--[a-z-]+=/.test(a) ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a]));

function fail(message: string): never {
  process.stderr.write(`${SERVER_NAME}: ${message}\n`);
  process.exit(1);
}

if (args.includes('--help') || args.includes('-h')) {
  process.stderr.write(
    `${SERVER_NAME} ${SERVER_VERSION} — token-saving MCP server (stdio)\n\n` +
      `Usage: mcp-skim [workspace-dir] [--tools outline,read_lines,...] [--max-file-size <KB>]\n\n` +
      `  workspace-dir   Root folder the tools may read. Default: $MCP_SKIM_ROOT or the current directory.\n` +
      `  --max-file-size Positive integer KB (1000 bytes). Default: $MCP_SKIM_MAX_FILE_KB or 1000 for scans.\n` +
      `  --tools         Comma-separated subset of tools to expose.\n`,
  );
  process.exit(0);
}
if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write(`${SERVER_VERSION}\n`);
  process.exit(0);
}

const toolsIdx = args.indexOf('--tools');
const tools = toolsIdx !== -1 ? args[toolsIdx + 1]?.split(',').map((s) => s.trim()) : undefined;
const unknown = args.find((a) => a.startsWith('--') && a !== '--tools' && a !== '--max-file-size');
if (unknown) fail(`unknown option ${unknown} (see --help)`);
if (toolsIdx !== -1) {
  // A misspelt name would otherwise leave the client with no tools and no reason why.
  const known = TOOLS.map((t) => t.name);
  const wrong = tools?.filter((name) => !known.includes(name)) ?? [''];
  if (wrong.length) fail(`unknown tool "${wrong[0]}" in --tools. Tools: ${known.join(', ')}`);
}
const sizeIdx = args.indexOf('--max-file-size');
const size = sizeIdx === -1 ? process.env.MCP_SKIM_MAX_FILE_KB : (args[sizeIdx + 1] ?? '');
const maxFileBytes = size === undefined ? undefined : Number(size) * 1000;
if (size !== undefined && (!/^\d+$/.test(size) || !Number.isSafeInteger(maxFileBytes) || Number(size) < 1)) {
  process.stderr.write('Expected a positive integer in KB for --max-file-size or MCP_SKIM_MAX_FILE_KB\n');
  process.exit(1);
}
const positional = args.filter(
  (a, i) => !a.startsWith('--') && (toolsIdx === -1 || i !== toolsIdx + 1) && (sizeIdx === -1 || i !== sizeIdx + 1),
);
const root = resolve(positional[0] ?? process.env.MCP_SKIM_ROOT ?? process.cwd());

if (!existsSync(root) || !statSync(root).isDirectory()) {
  process.stderr.write(`${SERVER_NAME}: workspace directory not found: ${root}\n`);
  process.exit(1);
}

serveStdio({ root, tools, maxFileBytes });
process.stderr.write(`${SERVER_NAME} ${SERVER_VERSION} serving ${root}\n`);
