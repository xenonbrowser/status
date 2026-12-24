import { themeHeadScript, themeCssVars, themeToggleBtn, themeBodyScript } from './theme.js';
import { encodePathSegment } from './path.js';

export function renderIncidentPage(slug: string, incidentId: string, isCustomDomain = false): string {
  const slugPath = encodePathSegment(slug);
  const incidentPath = encodePathSegment(incidentId);
  const statusHref = isCustomDomain ? '/' : `/status/${slugPath}`;
  const historyHref = isCustomDomain ? '/history' : `/status/${slugPath}/history`;
  const uptimeHref = `${historyHref}?tab=uptime`;
  const dataHref = isCustomDomain
    ? `/incidents/${incidentPath}/data`
    : `/status/${slugPath}/incidents/${incidentPath}/data`;

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Incident</title>
  ${themeHeadScript()}
  <style>
    ${themeCssVars()}
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:var(--bg);color:var(--text)}
    .topbar{border-bottom:1px solid var(--border);background:var(--surface)}
    .topbar-inner{max-width:820px;margin:auto;padding:1rem 1.5rem;display:flex;align-items:center;gap:1rem}
    .brand{font-size:.95rem;font-weight:700;color:var(--heading);text-decoration:none;margin-right:auto}
    .nav{display:flex;gap:.35rem;align-items:center}
    .nav a{font-size:.76rem;font-weight:600;color:var(--text-muted);text-decoration:none;padding:.5rem .65rem;border-radius:7px}
    .nav a:hover{background:var(--border-faint);color:var(--heading)}
    .container{max-width:820px;margin:0 auto;padding:3rem 1.5rem}
    .eyebrow{font-size:.72rem;text-transform:uppercase;letter-spacing:.08em;font-weight:700;color:var(--text-faint);margin-bottom:.65rem}
    h1{font-size:1.7rem;line-height:1.25;color:var(--heading);letter-spacing:-.025em;max-width:720px}
    .meta{display:flex;align-items:center;gap:.65rem;flex-wrap:wrap;margin-top:1rem;color:var(--text-muted);font-size:.82rem}
    .status{font-size:.68rem;font-weight:750;text-transform:uppercase;letter-spacing:.05em;padding:.28rem .55rem;border-radius:999px}
    .status-critical{background:var(--red-bg);color:var(--red-text)}
    .status-warning{background:var(--yellow-bg);color:var(--yellow-text)}
    .status-info{background:var(--blue-bg);color:var(--blue-text)}
    .status-resolved{background:var(--green-bg);color:var(--green)}
    .components{margin:2rem 0;padding:1rem 1.1rem;border:1px solid var(--border);border-radius:9px;background:var(--surface)}
    .components-label{font-size:.7rem;text-transform:uppercase;letter-spacing:.07em;color:var(--text-faint);font-weight:700;margin-bottom:.65rem}
    .chips{display:flex;gap:.4rem;flex-wrap:wrap}
    .chip{font-size:.75rem;color:var(--text-muted);background:var(--border-faint);padding:.3rem .55rem;border-radius:6px}
    .timeline{margin-top:2.25rem}
    .timeline-label{font-size:.72rem;text-transform:uppercase;letter-spacing:.08em;color:var(--text-faint);font-weight:700;margin-bottom:1rem}
    .update{position:relative;padding:0 0 1.5rem 1.65rem}
    .update:not(:last-child)::after{content:'';position:absolute;left:5px;top:14px;bottom:0;width:1px;background:var(--border)}
    .dot{position:absolute;left:0;top:.35rem;width:11px;height:11px;border-radius:50%;background:var(--surface);border:3px solid var(--text-faint);z-index:1}
    .update-resolved .dot{border-color:#22c55e}.update-investigating .dot{border-color:#ef4444}.update-monitoring .dot{border-color:#3b82f6}.update-identified .dot{border-color:#f59e0b}
    .update-head{display:flex;align-items:baseline;gap:.55rem;flex-wrap:wrap;margin-bottom:.35rem}
    .update-status{font-size:.88rem;font-weight:700;color:var(--heading);text-transform:capitalize}
    .update-time{font-size:.73rem;color:var(--text-faint)}
    .update-message{font-size:.9rem;line-height:1.6;color:var(--text-muted);white-space:pre-wrap}
    .footer{margin-top:2rem;padding-top:1.25rem;border-top:1px solid var(--border);font-size:.78rem}
    .footer a{color:var(--text-muted);text-decoration:none}
    .loading,.error{text-align:center;padding:5rem 1rem;color:var(--text-faint)}
    .theme-btn{position:fixed;top:.65rem;right:.65rem;z-index:10}
    @media(max-width:620px){.topbar-inner{padding-right:4rem}.nav a:nth-child(3){display:none}.container{padding-top:2rem}h1{font-size:1.4rem}}
  </style>
</head>
<body>
<div class="theme-btn">${themeToggleBtn()}</div>
<header class="topbar"><div class="topbar-inner"><a class="brand" href="${statusHref}" id="brand">Status</a><nav class="nav" aria-label="Status navigation"><a href="${statusHref}">Current</a><a href="${historyHref}">Incidents</a><a href="${uptimeHref}">Uptime</a></nav></div></header>
<main class="container" id="root"><div class="loading">Loading incident&hellip;</div></main>
<script>
  const DATA_HREF = ${JSON.stringify(dataHref)};

  function esc(value) {
    return String(value ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function dateTime(timestamp) {
    return new Date(timestamp * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function duration(startedAt, resolvedAt) {
    if (!resolvedAt) return 'Ongoing';
    const seconds = Math.max(0, resolvedAt - startedAt);
    if (seconds < 3600) return Math.max(1, Math.round(seconds / 60)) + ' minutes';
    if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ' + Math.round((seconds % 3600) / 60) + 'm';
    return Math.floor(seconds / 86400) + 'd ' + Math.floor((seconds % 86400) / 3600) + 'h';
  }

  async function load() {
    try {
      const response = await fetch(DATA_HREF);
      if (!response.ok) throw new Error('Incident not found');
      const data = await response.json();
      const incident = data.incident;
      document.title = incident.title + ' — ' + data.page.name;
      document.getElementById('brand').textContent = data.page.name;
      const severity = incident.severity || 'info';
      const stateClass = incident.resolved_at ? 'resolved' : severity;
      const stateLabel = incident.resolved_at ? 'Resolved' : severity === 'critical' ? 'Major incident' : severity === 'warning' ? (/^scheduled maintenance/i.test(incident.title) ? 'Maintenance' : 'Degraded performance') : 'Information';
      const components = (incident.affected_components || []).map(name => '<span class="chip">' + esc(name) + '</span>').join('');
      const updates = (incident.updates || []).map(update =>
        '<article class="update update-' + esc(update.status) + '"><span class="dot" aria-hidden="true"></span>' +
        '<div class="update-head"><span class="update-status">' + esc(update.status) + '</span><time class="update-time" datetime="' + new Date(update.created_at * 1000).toISOString() + '">' + dateTime(update.created_at) + '</time></div>' +
        '<div class="update-message">' + esc(update.message) + '</div></article>'
      ).join('');
      document.getElementById('root').innerHTML =
        '<div class="eyebrow">Incident report</div><h1>' + esc(incident.title) + '</h1>' +
        '<div class="meta"><span class="status status-' + stateClass + '">' + stateLabel + '</span><span>Started ' + dateTime(incident.started_at) + '</span><span>&middot;</span><span>' + duration(incident.started_at, incident.resolved_at) + '</span></div>' +
        (components ? '<section class="components"><div class="components-label">Affected services</div><div class="chips">' + components + '</div></section>' : '') +
        '<section class="timeline"><div class="timeline-label">Updates</div>' + (updates || '<p class="update-message">No updates have been posted.</p>') + '</section>' +
        '<div class="footer"><a href="${statusHref}">&larr; Current status</a> &nbsp;&middot;&nbsp; <a href="${historyHref}">Incident history</a></div>';
    } catch (error) {
      document.getElementById('root').innerHTML = '<div class="error">This incident could not be found.</div>';
    }
  }
  load();
</script>
${themeBodyScript()}
</body>
</html>`;
}
