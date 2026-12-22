import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { PathError } from './files.js';
import { Stats } from './tokens.js';
import { ArgError, TOOLS, type ToolContext } from './tools.js';

export const SERVER_NAME = 'mcp-skim';
export const SERVER_VERSION = '0.1.0';
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

type Id = string | number | null;
interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: Id;
  method: string;
  params?: Record<string, unknown>;
}

export interface ServerOptions {
  /** Workspace root. Every path is resolved inside it. */
  root: string;
  /** Only expose these tools (by name). Default: all. */
  tools?: readonly string[];
  maxFileBytes?: number;
}

export interface SkimServer {
  /** Handles one JSON-RPC message; returns the response, or undefined for notifications. */
  handle(message: unknown): Promise<object | undefined>;
  readonly stats: Stats;
}

const err = (id: Id, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
const ok = (id: Id, result: unknown) => ({ jsonrpc: '2.0', id, result });

/** Creates a transport-independent MCP server. */
export function createServer(options: ServerOptions): SkimServer {
  const stats = new Stats();
  const ctx: ToolContext = { root: options.root, stats, maxFileBytes: options.maxFileBytes };
  const tools = options.tools ? TOOLS.filter((t) => options.tools!.includes(t.name)) : TOOLS;

  async function handle(message: unknown): Promise<object | undefined> {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) {
      return err(null, -32600, 'Invalid Request');
    }
    const req = message as JsonRpcRequest;
    const isNotification = !('id' in req) || req.id === undefined;
    const id = req.id ?? null;
    if (typeof req.method !== 'string') return isNotification ? undefined : err(id, -32600, 'Invalid Request');

    switch (req.method) {
      case 'initialize': {
        const requested = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : '';
        return ok(id, {
          protocolVersion: SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          instructions:
            'Token-saving, read-only tools for this workspace. Prefer outline -> read_lines over reading whole files, ' +
            'find_symbol over search+read, and compress for long logs. Call savings to see what was saved.',
        });
      }
      case 'ping':
        return ok(id, {});
      case 'tools/list':
        return ok(id, {
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: { readOnlyHint: true, openWorldHint: false },
          })),
        });
      case 'tools/call': {
        const name = req.params?.name;
        const tool = tools.find((t) => t.name === name);
        if (!tool) return err(id, -32602, `Unknown tool: ${String(name)}`);
        const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
        try {
          return ok(id, { content: [{ type: 'text', text: tool.run(args, ctx) }] });
        } catch (e) {
          // Tool errors are reported to the model as results, so it can recover.
          const msg = e instanceof ArgError || e instanceof PathError ? e.message : `Error: ${(e as Error).message}`;
          return ok(id, { content: [{ type: 'text', text: msg }], isError: true });
        }
      }
      default:
        if (isNotification) return undefined; // e.g. notifications/initialized, notifications/cancelled
        return err(id, -32601, `Method not found: ${req.method}`);
    }
  }

  return { handle, stats };
}

/** Runs the server over newline-delimited JSON-RPC (the MCP stdio transport). */
export function serveStdio(options: ServerOptions, input: Readable = process.stdin, output: Writable = process.stdout): SkimServer {
  const server = createServer(options);
  const rl = createInterface({ input, crlfDelay: Infinity });
  // Process messages one at a time so responses keep request order.
  let queue: Promise<void> = Promise.resolve();
  rl.on('line', (line) => {
    if (line.trim() === '') return;
    queue = queue.then(async () => {
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        output.write(JSON.stringify(err(null, -32700, 'Parse error')) + '\n');
        return;
      }
      const res = await server.handle(msg);
      if (res) output.write(JSON.stringify(res) + '\n');
    });
  });
  return server;
}
