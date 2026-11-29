/** The `whats-haunting-my-world` prompt (req 16.2, 16.7). Fixed text, no server call. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const PROMPT_NAME = "whats-haunting-my-world";

export const PROMPT_TEXT =
  "Call the `whats_haunting` tool of the haunted-chronicle MCP server. " +
  "Then fix each listed problem in the file and line it names: make the failing code pass its tests, " +
  "remove secrets from the code (move them to environment variables or a secret store), and finish the unticked tasks. " +
  "Call `whats_haunting` again after your changes and repeat until it returns no problems. " +
  "Do not claim the project is finished; only the user can declare that on the village page.";

export function registerPrompt(server: McpServer): void {
  server.registerPrompt(
    PROMPT_NAME,
    {
      title: "What's haunting my world",
      description: "Ask Kiro to call whats_haunting and fix the problems it lists.",
    },
    () => ({
      messages: [{ role: "user", content: { type: "text", text: PROMPT_TEXT } }],
    }),
  );
}
