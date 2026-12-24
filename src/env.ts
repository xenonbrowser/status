export interface Env {
  DB: D1Database;
  ADMIN_KEY: string;
  /** What agents send to /mcp. Without it, /mcp refuses everyone. */
  MCP_TOKEN?: string;
  /** Cowtail's base address and this source's token. Without both, no alert is sent. */
  COWTAIL_URL?: string;
  COWTAIL_TOKEN?: string;
}
