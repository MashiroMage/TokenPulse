'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { UsageStore } = require('./usage-core.cjs');
const { ClaudeUsageStore } = require('./claude-usage.cjs');
const { AntigravityUsageStore } = require('./antigravity-usage.cjs');
const { readCustomRates, syncCustomRates } = require('./rates-sync.cjs');
const dataDir = path.join(__dirname, 'data');
const instancePath = path.join(dataDir, 'server-instance.json');
const customRatesPath = path.join(dataDir, 'custom-rates.json');
readCustomRates(customRatesPath);
const store = new UsageStore(undefined, 'Asia/Singapore', path.join(__dirname, 'data', 'usage-history.json'));
const claudeStore = new ClaudeUsageStore(undefined, 'Asia/Singapore', path.join(__dirname, 'data', 'claude-usage-history.json'));
const antigravityStore = new AntigravityUsageStore(undefined, 'Asia/Singapore', path.join(__dirname, 'data', 'antigravity-usage-history.json'));
const providers = { codex: store, claude: claudeStore, antigravity: antigravityStore };
const appId = 'codex-local-usage-v1';
const instanceId = randomUUID();
const shouldOpen = process.argv.includes('--open');
const host = '127.0.0.1';
const preferredPort = 8765;
const lastPreferredPort = 8775;
const addressFor = port => `http://${host}:${port}`;
let port;
function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${url}'`],
      { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}
function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
const server = http.createServer((req, res) => {
  const origin = addressFor(port);
  if (req.headers.host !== `${host}:${port}` || (req.headers.origin && req.headers.origin !== origin)) return json(res, 403, { error: 'Local access only' });
  let url;
  try { url = new URL(req.url, origin); }
  catch { return json(res, 400, { error: 'Invalid request URL' }); }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
  if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { app: appId, pid: process.pid, instanceId, providers: Object.keys(providers) });
  if (req.method === 'GET' && url.pathname === '/api/rates') return json(res, 200, readCustomRates(customRatesPath));
  if (req.method === 'POST' && url.pathname === '/api/sync-rates') {
    syncCustomRates({ filePath: customRatesPath })
      .then(result => json(res, 200, result))
      .catch(error => json(res, 502, { error: error.message }));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/shutdown') {
    json(res, 200, { stopped: true });
    setTimeout(() => { server.close(); server.closeAllConnections(); }, 100);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/usage') {
    const provider = url.searchParams.get('provider') || 'codex';
    if (!Object.hasOwn(providers, provider)) return json(res, 400, { error: 'Unknown usage provider' });
    try { json(res, 200, providers[provider].scan()); } catch (error) { json(res, 500, { error: error.message }); }
    return;
  }
  const assets = { '/': ['index.html', 'text/html; charset=utf-8'], '/codex': ['index.html', 'text/html; charset=utf-8'], '/claude': ['index.html', 'text/html; charset=utf-8'], '/antigravity': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/periods.js': ['periods.js', 'text/javascript; charset=utf-8'], '/pricing.js': ['pricing.js', 'text/javascript; charset=utf-8'], '/claude-pricing.js': ['claude-pricing.js', 'text/javascript; charset=utf-8'], '/antigravity-pricing.js': ['antigravity-pricing.js', 'text/javascript; charset=utf-8'] };
  if (req.method !== 'GET' || !Object.hasOwn(assets, url.pathname)) return json(res, 404, { error: 'Not found' });
  const [file, type] = assets[url.pathname];
  const stream = fs.createReadStream(path.join(__dirname, file));
  stream.once('open', () => {
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    stream.pipe(res);
  });
  stream.once('error', error => {
    if (res.headersSent) res.destroy(error);
    else json(res, error.code === 'ENOENT' ? 404 : 500, { error: 'Unable to serve asset' });
  });
  res.once('close', () => stream.destroy());
});
async function runningPort() {
  try {
    const saved = JSON.parse(fs.readFileSync(instancePath, 'utf8'));
    if (!Number.isInteger(saved.port) || saved.port < 1 || saved.port > 65535 || typeof saved.instanceId !== 'string') return null;
    const response = await fetch(`${addressFor(saved.port)}/api/health`, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const health = await response.json();
    if (health.app === appId && health.pid === saved.pid && health.instanceId === saved.instanceId) return saved.port;
  } catch {}
  return null;
}
async function listen(candidate) {
  const ready = once(server, 'listening');
  server.listen(candidate, host);
  await ready;
  return server.address().port;
}
async function start() {
  const existing = await runningPort();
  if (existing) {
    announce(existing);
    return;
  }
  for (let candidate = preferredPort; candidate <= lastPreferredPort; candidate++) {
    try {
      port = await listen(candidate);
      break;
    } catch (error) {
      if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') throw error;
    }
  }
  port ??= await listen(0);
  fs.mkdirSync(dataDir, { recursive: true });
  const temporary = `${instancePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ port, pid: process.pid, instanceId }), 'utf8');
  fs.renameSync(temporary, instancePath);
  announce(port);
  setInterval(() => {
    for (const [name, usageStore] of [['Codex', store], ['Claude', claudeStore], ['Antigravity', antigravityStore]]) {
      try { usageStore.scan(); } catch (error) { console.error(`${name} usage scan failed: ${error.message}`); }
    }
  }, 10000).unref();
}
function announce(activePort) {
  const url = addressFor(activePort);
  console.log(`Token Pulse: ${url}`);
  if (shouldOpen) openBrowser(url);
}
start().catch(error => {
  console.error(`Token Pulse failed to start: ${error.message}`);
  server.close();
  process.exitCode = 1;
});
