/** What a token for /mcp can be allowed. A tool names the scope it needs. */
export const SCOPES = {
  'status:read': 'Read the status, incidents and private check details',
  'incidents:post': 'Publish a new incident',
  'incidents:update': 'Update and resolve existing incidents',
  // No tool needs these yet. They are named here so that no incident scope ever comes to include them.
  'announcements:draft': 'Write announcement drafts',
  'announcements:preview': 'Preview an announcement and its audience',
  'announcements:submit': 'Submit an announcement the owner approved elsewhere',
  'announcements:health': 'Read delivery totals',
};
export type Scope = keyof typeof SCOPES;

/** All that the older shared `MCP_TOKEN` can do. Never add to it. */
export const SHARED_TOKEN_SCOPES: Scope[] = ['status:read', 'incidents:post', 'incidents:update'];
