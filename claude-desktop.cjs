'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function directories(folder) {
  try { return fs.readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => path.join(folder, entry.name)); }
  catch { return []; }
}
function desktopDataRoots() {
  const profile = os.homedir();
  const roaming = process.env.APPDATA || path.join(profile, 'AppData', 'Roaming');
  const local = process.env.LOCALAPPDATA || path.join(profile, 'AppData', 'Local');
  const moved = path.join(local, 'Claude-Data');
  const candidates = [path.join(roaming, 'Claude'), moved, ...directories(moved),
    ...directories(path.join(local, 'Packages')).filter(folder => /^Claude_/i.test(path.basename(folder)))
      .map(folder => path.join(folder, 'LocalCache', 'Roaming', 'Claude'))];
  if (process.platform === 'darwin') candidates.push(path.join(profile, 'Library', 'Application Support', 'Claude'));
  if (process.platform === 'linux') candidates.push(path.join(process.env.XDG_CONFIG_HOME || path.join(profile, '.config'), 'Claude'));
  return [...new Set(candidates)].filter(folder => fs.existsSync(folder));
}
function desktopProjects(roots) {
  const found = new Set();
  function visit(folder, depth) {
    if (depth > 7) return;
    for (const child of directories(folder)) {
      const name = path.basename(child);
      if (name === 'projects') { found.add(child); continue; }
      if (['skills-plugin', 'node_modules', '.git', 'tool-results'].includes(name)) continue;
      visit(child, depth + 1);
    }
  }
  for (const root of roots) for (const folder of ['claude-code-sessions', 'local-agent-mode-sessions']) visit(path.join(root, folder), 0);
  return [...found];
}
const percent = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
function readDesktopUsage(roots) {
  let latest = null;
  for (const root of roots) {
    const file = path.join(root, 'plan-usage-history.json');
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Read only the numeric usage cache. Never read browser cookies, account tokens or conversations.
      if (![1, 2].includes(data.version) || !Array.isArray(data.samples)) continue;
      const valid = data.samples.filter(sample => Number.isFinite(sample?.t) && sample.t > 0 && Number.isFinite(new Date(sample.t).getTime()));
      const newest = valid.reduce((last, sample) => !last || sample.t > last.t ? sample : last, null);
      if (!newest || (latest && newest.t <= latest.timestamp)) continue;
      // Each sample is a snapshot. Missing fields must not inherit older percentages or other accounts.
      const usage = data.version === 1 ? newest : newest.u;
      // Last 7 days of the same account, for the quota trend. Account identifiers are not returned.
      const history = valid.filter(sample => sample.org === newest.org && sample.t >= newest.t - 7 * 86400000)
        .map(sample => { const u = data.version === 1 ? sample : sample.u; return { t: sample.t, fh: percent(u?.fh), sd: percent(u?.sd) }; })
        .filter(point => point.fh !== null || point.sd !== null).sort((a, b) => a.t - b.t);
      latest = { timestamp: newest.t, fiveHourPercent: percent(usage?.fh), sevenDayPercent: percent(usage?.sd),
        coworkSevenDayPercent: data.version === 2 ? percent(usage?.cw) : null, source: file, history };
    } catch { /* Missing or partially written desktop caches do not block Code transcript statistics. */ }
  }
  return latest ? { ...latest, recordedAt: new Date(latest.timestamp).toISOString(), scope: 'subscription', cached: true } : null;
}
module.exports = { desktopDataRoots, desktopProjects, readDesktopUsage };
