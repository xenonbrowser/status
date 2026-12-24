import { themeHeadScript, themeCssVars, themeToggleBtn, themeBodyScript } from './theme.js';
import { encodePathSegment } from './path.js';

export function renderHistoryPage(slug: string, isCustomDomain = false): string {
  const slugPath = encodePathSegment(slug);
  const statusHref = isCustomDomain ? '/' : `/status/${slugPath}`;
  const incidentBaseHref = isCustomDomain ? '/incidents/' : `/status/${slugPath}/incidents/`;
  const dataHref = `/status/${slugPath}/history/data`;

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Status history</title>
  ${themeHeadScript()}
  <style>
    ${themeCssVars()}
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:var(--bg);color:var(--text)}
    .topbar{border-bottom:1px solid var(--border);background:var(--surface)}
    .topbar-inner{max-width:980px;margin:auto;padding:1rem 1.5rem;display:flex;align-items:center;gap:1rem}
    .brand{font-size:.95rem;font-weight:700;color:var(--heading);text-decoration:none;margin-right:auto}
    .current-link{font-size:.78rem;color:var(--text-muted);text-decoration:none;padding:.45rem .65rem;border-radius:7px}
    .current-link:hover{background:var(--border-faint);color:var(--heading)}
    .container{max-width:980px;margin:0 auto;padding:2.75rem 1.5rem 4rem}
    h1{font-size:1.55rem;line-height:1.3;color:var(--heading);letter-spacing:-.02em}
    .subtitle{font-size:.88rem;color:var(--text-muted);margin-top:.4rem}
    .tabs{display:flex;gap:1.25rem;margin:2rem 0;border-bottom:1px solid var(--border)}
    .tab{appearance:none;border:0;background:none;color:var(--text-muted);font:inherit;font-size:.85rem;font-weight:650;padding:.7rem 0 .8rem;position:relative;cursor:pointer}
    .tab[aria-selected="true"]{color:var(--heading)}
    .tab[aria-selected="true"]::after{content:'';position:absolute;left:0;right:0;bottom:-1px;height:2px;background:var(--accent)}
    .panel[hidden]{display:none}
    .month{margin-bottom:2.25rem}
    .month-title{font-size:.82rem;text-transform:uppercase;letter-spacing:.07em;color:var(--text-faint);font-weight:700;margin-bottom:.75rem}
    .incident-list{display:grid;gap:.55rem}
    .incident-row{display:flex;align-items:flex-start;gap:1rem;padding:.9rem 1rem;border:1px solid var(--border);border-radius:9px;background:var(--surface);color:var(--text);text-decoration:none}
    .incident-row:hover{border-color:var(--text-faint)}
    .incident-dot{width:9px;height:9px;border-radius:50%;margin-top:.35rem;flex:none}.dot-critical{background:#ef4444}.dot-warning{background:#f59e0b}.dot-info{background:#3b82f6}
    .incident-main{min-width:0;flex:1}.incident-name{display:block;font-size:.88rem;font-weight:650;color:var(--heading);line-height:1.35}.incident-meta{display:block;font-size:.75rem;color:var(--text-faint);margin-top:.25rem}
    .incident-state{font-size:.7rem;color:var(--text-muted);white-space:nowrap;text-transform:capitalize}
    .incident-extra{display:none}.month.expanded .incident-extra{display:flex}
    .show-month{margin-top:.65rem;border:1px solid var(--border);border-radius:7px;background:var(--surface);color:var(--text-muted);font:inherit;font-size:.77rem;font-weight:650;cursor:pointer;padding:.45rem .7rem}
    .show-month:hover{color:var(--heading);border-color:var(--text-faint)}
    .empty{padding:2rem 0;color:var(--text-faint);font-size:.88rem}
    .uptime-intro{font-size:.84rem;color:var(--text-muted);margin-bottom:1.25rem}
    .service-history{padding:1rem 1.1rem 1.15rem;border:1px solid var(--border);border-radius:10px;background:var(--surface);margin-bottom:.75rem}
    .service-head{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;margin-bottom:.8rem}.service-name{font-size:.9rem;font-weight:700;color:var(--heading)}.service-percent{font-size:.78rem;color:var(--text-muted)}
    .month-summaries{display:grid;grid-template-columns:repeat(3,1fr);gap:.45rem;margin-bottom:.85rem}.month-summary{padding:.55rem .65rem;border-radius:7px;background:var(--bg);border:1px solid var(--border-faint)}.month-summary-name{display:block;font-size:.68rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:.04em}.month-summary-value{display:block;margin-top:.15rem;font-size:.8rem;font-weight:650;color:var(--heading)}
    .day-scroll{overflow-x:auto;padding:.2rem 0 4.2rem;margin-bottom:-3.8rem}
    .day-grid{display:grid;grid-template-columns:repeat(90,minmax(6px,1fr));gap:2px;min-width:720px;height:31px}
    .day{position:relative;min-width:0;border-radius:2px;outline:none}.day-up{background:#86efac}.day-down{background:#fca5a5}.day-degraded{background:#fde68a}.day-unknown{background:var(--border)}
    .day:hover,.day:focus{box-shadow:0 0 0 2px var(--heading);z-index:4}
    .day-popover{display:none;position:absolute;top:calc(100% + 8px);left:50%;transform:translateX(-50%);width:230px;padding:.65rem .7rem;border-radius:8px;background:var(--heading);color:var(--bg);box-shadow:0 8px 24px rgba(0,0,0,.25);font-size:.72rem;line-height:1.4;z-index:20;text-align:left}
    .day:hover .day-popover,.day:focus .day-popover,.day:focus-within .day-popover{display:block}
    .day-popover strong{display:block;margin-bottom:.2rem}.day-popover a{display:block;color:inherit;text-decoration:underline;margin-top:.28rem}
    .day-popover::after{content:'';position:absolute;bottom:100%;left:50%;margin-left:-5px;border:5px solid transparent;border-bottom-color:var(--heading)}
    .day:nth-child(-n+15) .day-popover{left:0;transform:none}.day:nth-last-child(-n+15) .day-popover{left:auto;right:0;transform:none}
    .bar-foot{display:flex;justify-content:space-between;margin-top:.4rem;font-size:.7rem;color:var(--text-faint)}
    .legend{display:flex;gap:.85rem;flex-wrap:wrap;margin-top:1rem;font-size:.72rem;color:var(--text-faint)}.legend span{display:flex;align-items:center;gap:.3rem}.legend i{width:8px;height:8px;border-radius:2px}
    .loading,.error{text-align:center;padding:5rem 1rem;color:var(--text-faint)}
    .theme-btn{position:fixed;top:.65rem;right:.65rem;z-index:30}
    @media(max-width:620px){.topbar-inner{padding-right:4rem}.container{padding-top:2rem}.incident-state{display:none}.day-popover{left:0;transform:none}.day-popover::after{left:8px}}
  </style>
</head>
<body>
<div class="theme-btn">${themeToggleBtn()}</div>
<header class="topbar"><div class="topbar-inner"><a id="brand" class="brand" href="${statusHref}">Status</a><a class="current-link" href="${statusHref}">Current status</a></div></header>
<main class="container">
  <h1>Status history</h1>
  <p class="subtitle">Incidents and service availability over the past 90 days.</p>
  <div class="tabs" role="tablist" aria-label="History views"><button class="tab" id="incidents-tab" role="tab" aria-controls="incidents-panel">Incidents</button><button class="tab" id="uptime-tab" role="tab" aria-controls="uptime-panel">Uptime</button></div>
  <section class="panel" id="incidents-panel" role="tabpanel"><div class="loading">Loading incidents&hellip;</div></section>
  <section class="panel" id="uptime-panel" role="tabpanel" hidden><div class="loading">Loading uptime&hellip;</div></section>
</main>
<script>
  const DATA_HREF = ${JSON.stringify(dataHref)};
  const INCIDENT_BASE = ${JSON.stringify(incidentBaseHref)};
  let pageData = null;

  function esc(value) {
    return String(value ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function monthKey(timestamp) {
    return new Date(timestamp * 1000).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  function shortDate(timestamp) {
    return new Date(timestamp * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function duration(start, end) {
    if (!end) return 'Ongoing';
    const seconds = Math.max(0, end - start);
    if (seconds < 3600) return Math.max(1, Math.round(seconds / 60)) + 'm';
    if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ' + Math.round((seconds % 3600) / 60) + 'm';
    return Math.floor(seconds / 86400) + 'd ' + Math.floor((seconds % 86400) / 3600) + 'h';
  }

  function renderIncidents() {
    const incidents = pageData.incident_summaries || [];
    const groups = new Map();
    incidents.forEach(incident => {
      const key = monthKey(incident.started_at);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(incident);
    });
    const html = [...groups.entries()].map(([month, entries], monthIndex) => {
      const rows = entries.map((incident, index) =>
        '<a class="incident-row ' + (index >= 3 ? 'incident-extra' : '') + '" href="' + INCIDENT_BASE + encodeURIComponent(incident.id) + '">' +
        '<span class="incident-dot dot-' + esc(incident.severity) + '"></span><span class="incident-main"><span class="incident-name">' + esc(incident.title) + '</span>' +
        '<span class="incident-meta">' + shortDate(incident.started_at) + ' &middot; ' + duration(incident.started_at, incident.resolved_at) + (incident.monitor_name ? ' &middot; ' + esc(incident.monitor_name) : '') + '</span></span>' +
        '<span class="incident-state">' + esc(incident.status) + '</span></a>'
      ).join('');
      return '<section class="month" id="month-' + monthIndex + '"><h2 class="month-title">' + esc(month) + '</h2><div class="incident-list">' + rows + '</div>' +
        (entries.length > 3 ? '<button class="show-month" type="button" data-month="month-' + monthIndex + '" data-count="' + (entries.length - 3) + '">Show ' + (entries.length - 3) + ' more</button>' : '') + '</section>';
    }).join('');
    document.getElementById('incidents-panel').innerHTML = html || '<div class="empty">No incidents were recorded in this period.</div>';
    document.querySelectorAll('.show-month').forEach(button => button.addEventListener('click', () => {
      const month = document.getElementById(button.dataset.month);
      const expanded = month.classList.toggle('expanded');
      button.textContent = expanded ? 'Show fewer' : 'Show ' + button.dataset.count + ' more';
    }));
  }

  function dailyStatus(day) {
    if (!day || !day.total) return 'unknown';
    if (day.up < day.total) return 'down';
    if (day.degraded > 0) return 'degraded';
    return 'up';
  }

  function renderUptime() {
    const uptimeDays = pageData.uptime_days || 90;
    const today = Math.floor(Date.now() / 86400000) * 86400;
    const start = today - (uptimeDays - 1) * 86400;
    const incidents = pageData.incident_summaries || [];
    const services = (pageData.uptime || []).map(service => {
      const byDay = new Map((service.days || []).map(day => [day.day_start, day]));
      let total = 0, up = 0;
      const cells = [];
      const monthly = new Map();
      for (let i = 0; i < uptimeDays; i++) {
        const dayStart = start + i * 86400;
        const day = byDay.get(dayStart);
        const status = dailyStatus(day);
        const month = new Date(dayStart * 1000).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
        const current = monthly.get(month) || { total: 0, up: 0 };
        if (day) {
          total += day.total || 0;
          up += day.up || 0;
          current.total += day.total || 0;
          current.up += day.up || 0;
        }
        monthly.set(month, current);
        const related = incidents.filter(incident =>
          incident.started_at < dayStart + 86400 &&
          (incident.resolved_at === null || incident.resolved_at > dayStart) &&
          (incident.source === 'notice'
            ? incident.severity === 'critical' && !/^scheduled maintenance:/i.test(incident.title)
            : incident.monitor_id === service.id)
        );
        const relatedLinks = related.map(incident => '<a href="' + INCIDENT_BASE + encodeURIComponent(incident.id) + '">' + esc(incident.title) + '</a>').join('');
        const date = new Date(dayStart * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
        const detail = status === 'unknown' ? 'No data recorded.' : status === 'up' ? 'No downtime recorded.' : status === 'degraded' ? 'Degraded performance recorded.' : 'Downtime recorded.';
        const tabIndex = status === 'unknown' ? '-1' : '0';
        cells.push('<div class="day day-' + status + '" tabindex="' + tabIndex + '" aria-label="' + esc(date + ': ' + detail) + '"><div class="day-popover"><strong>' + esc(date) + '</strong>' + detail + (relatedLinks ? '<div style="margin-top:.35rem">Related:</div>' + relatedLinks : '') + '</div></div>');
      }
      const percent = total ? ((up / total) * 100).toFixed(2).replace(/[.]00$/, '') : '—';
      const monthHtml = [...monthly.entries()].slice(-3).map(([month, values]) => {
        const monthPercent = values.total ? ((values.up / values.total) * 100).toFixed(2).replace(/[.]00$/, '') + '%' : 'No data';
        return '<div class="month-summary"><span class="month-summary-name">' + esc(month) + '</span><span class="month-summary-value">' + monthPercent + '</span></div>';
      }).join('');
      return '<section class="service-history"><div class="service-head"><h2 class="service-name">' + esc(service.name) + '</h2><span class="service-percent">' + percent + (total ? '% uptime' : ' no data') + '</span></div>' +
        '<div class="month-summaries">' + monthHtml + '</div><div class="day-scroll"><div class="day-grid">' + cells.join('') + '</div><div class="bar-foot"><span>Past ' + uptimeDays + ' days (UTC)</span><span>Today</span></div></div></section>';
    }).join('');
    document.getElementById('uptime-panel').innerHTML = '<p class="uptime-intro">Hover, focus, or tap a day to see downtime and related incidents.</p>' + services +
      '<div class="legend"><span><i class="day-up"></i>Operational</span><span><i class="day-degraded"></i>Degraded</span><span><i class="day-down"></i>Downtime</span><span><i class="day-unknown"></i>No data</span></div>';
  }

  function selectTab(tab, updateUrl = true) {
    const uptime = tab === 'uptime';
    document.getElementById('incidents-tab').setAttribute('aria-selected', String(!uptime));
    document.getElementById('uptime-tab').setAttribute('aria-selected', String(uptime));
    document.getElementById('incidents-panel').hidden = uptime;
    document.getElementById('uptime-panel').hidden = !uptime;
    if (updateUrl) history.replaceState(null, '', uptime ? '?tab=uptime' : location.pathname);
  }

  document.getElementById('incidents-tab').addEventListener('click', () => selectTab('incidents'));
  document.getElementById('uptime-tab').addEventListener('click', () => selectTab('uptime'));
  document.getElementById('uptime-panel').addEventListener('click', event => {
    const day = event.target.closest('.day');
    if (day && !event.target.closest('a')) day.focus();
  });

  async function load() {
    try {
      const response = await fetch(DATA_HREF);
      if (!response.ok) throw new Error('History not found');
      pageData = await response.json();
      document.title = pageData.page.name + ' — Status history';
      document.getElementById('brand').textContent = pageData.page.name;
      renderIncidents();
      renderUptime();
      selectTab(new URLSearchParams(location.search).get('tab') === 'uptime' ? 'uptime' : 'incidents', false);
    } catch (error) {
      document.getElementById('incidents-panel').innerHTML = '<div class="error">History could not be loaded.</div>';
      document.getElementById('uptime-panel').innerHTML = '<div class="error">Uptime could not be loaded.</div>';
    }
  }
  load();
</script>
${themeBodyScript()}
</body>
</html>`;
}
