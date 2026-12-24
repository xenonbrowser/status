export interface Env {
  DB: D1Database;
  ADMIN_KEY: string;
  /** Cowtail's base address and this source's token. Without both, no alert is sent. */
  COWTAIL_URL?: string;
  COWTAIL_TOKEN?: string;
}
