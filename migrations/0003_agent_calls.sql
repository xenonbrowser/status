-- When an agent was called for this outage.
ALTER TABLE outages ADD COLUMN agent_called_at INTEGER;
CREATE INDEX outages_agent_called ON outages(agent_called_at) WHERE agent_called_at IS NOT NULL;
