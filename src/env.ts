export interface Env {
  DB: D1Database;
  ADMIN_KEY: string;
  /** Lets this page have the service check itself. Without it, the page reads the service's latest results. */
  HEALTH_KEY?: string;
  /** What agents send to /mcp. Without it, /mcp refuses everyone. */
  MCP_TOKEN?: string;
  /** Cowtail's base address and this source's token. Without both, no alert is sent. */
  COWTAIL_URL?: string;
  COWTAIL_TOKEN?: string;
  /** The webhook that starts an agent, and the key that signs each call. Without both, no agent is called. */
  AGENT_URL?: string;
  AGENT_SECRET?: string;
}
