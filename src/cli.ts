import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { serveStdio, SERVER_NAME, SERVER_VERSION } from './server.js';

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  process.stderr.write(
    `${SERVER_NAME} ${SERVER_VERSION} — token-saving MCP server (stdio)\n\n` +
      `Usage: mcp-skim [workspace-dir] [--tools outline,read_lines,...]\n\n` +
      `  workspace-dir   Root folder the tools may read. Default: $MCP_SKIM_ROOT or the current directory.\n` +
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
const positional = args.filter((a, i) => !a.startsWith('--') && (toolsIdx === -1 || i !== toolsIdx + 1));
const root = resolve(positional[0] ?? process.env.MCP_SKIM_ROOT ?? process.cwd());

if (!existsSync(root) || !statSync(root).isDirectory()) {
  process.stderr.write(`${SERVER_NAME}: workspace directory not found: ${root}\n`);
  process.exit(1);
}

serveStdio({ root, tools });
process.stderr.write(`${SERVER_NAME} ${SERVER_VERSION} serving ${root}\n`);
