export interface Env {
  DB: D1Database;
  /** Counts what one address sends to the admin page without being signed in. */
  ADMIN_LIMIT: RateLimit;
  /** Where the admin page runs, when that is not the public address, as in a local run. Passkeys only work there. */
  ADMIN_ORIGIN?: string;
  /** Lets this page have the service check itself. Without it, the page reads the service's latest results. */
  HEALTH_KEY?: string;
  /** The older token that agents share for /mcp. Without it, only the tokens in the database work. */
  MCP_TOKEN?: string;
  /** Cowtail's base address and this source's token. Without both, no alert is sent. */
  COWTAIL_URL?: string;
  COWTAIL_TOKEN?: string;
  /** The webhook that starts an agent, and the key that signs each call. Without both, no agent is called. */
  AGENT_URL?: string;
  AGENT_SECRET?: string;
}
