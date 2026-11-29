// `haunted-chronicle mcp`: runs the MCP_Server over stdio in the current Project directory.
// stdout carries MCP protocol messages only; diagnostics go to stderr (req 23.6).
import { runMcpServer } from '../mcp/index.js';

export async function run(_args: string[]): Promise<number> {
  await runMcpServer({ projectRoot: process.cwd() });
  return 0;
}
