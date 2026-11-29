/**
 * MCP_Server entry point: stdio transport, stdout carries MCP protocol messages only (req 23.6).
 * All diagnostics go to stderr. The server is a thin client of the village server (req 16.11).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { VillageClient } from "./client";
import { registerPrompt } from "./prompt";
import { registerTools } from "./tools";

export const MCP_SERVER_NAME = "haunted-chronicle";
export const MCP_SERVER_VERSION = "0.1.0";

export function createMcpServer(client: VillageClient): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { capabilities: { tools: {}, prompts: {} } },
  );
  registerTools(server, client);
  registerPrompt(server);
  return server;
}

export interface RunMcpOptions {
  projectRoot?: string;
}

/** Runs the MCP server over stdio until stdin closes. */
export async function runMcpServer(options: RunMcpOptions = {}): Promise<void> {
  // Guard against any stray console.log in this process reaching the protocol stream.
  console.log = (...args: unknown[]) => console.error(...args);
  console.info = console.log;

  const client = new VillageClient(options.projectRoot ?? process.cwd());
  const server = createMcpServer(client);
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((done) => {
    transport.onclose = () => done();
    process.stdin.once("end", () => done());
  });
  await server.connect(transport);

  // Make sure exactly one village runs for this Project as soon as the MCP server starts (req 16.11).
  client.ensureServer().catch((err: unknown) => {
    process.stderr.write(`haunted-chronicle mcp: ${err instanceof Error ? err.message : String(err)}\n`);
  });

  await closed;
  await server.close().catch(() => {});
}
