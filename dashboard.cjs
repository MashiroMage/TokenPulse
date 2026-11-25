'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { UsageStore } = require('./usage-core.cjs');
const { ClaudeUsageStore } = require('./claude-usage.cjs');
const { AntigravityUsageStore } = require('./antigravity-usage.cjs');
const { readCustomRates, syncCustomRates } = require('./rates-sync.cjs');
const customRatesPath = path.join(__dirname, 'data', 'custom-rates.json');
readCustomRates(customRatesPath);
const store = new UsageStore(undefined, 'Asia/Singapore', path.join(__dirname, 'data', 'usage-history.json'));
const claudeStore = new ClaudeUsageStore(undefined, 'Asia/Singapore', path.join(__dirname, 'data', 'claude-usage-history.json'));
const antigravityStore = new AntigravityUsageStore(undefined, 'Asia/Singapore', path.join(__dirname, 'data', 'antigravity-usage-history.json'));
const providers = { codex: store, claude: claudeStore, antigravity: antigravityStore };
const appId = 'codex-local-usage-v1';
const shouldOpen = process.argv.includes('--open');
let port = 8765;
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
  const origin = `http://127.0.0.1:${port}`;
  if (req.headers.host !== `127.0.0.1:${port}` || (req.headers.origin && req.headers.origin !== origin)) return json(res, 403, { error: 'Local access only' });
  let url;
  try { url = new URL(req.url, origin); }
  catch { return json(res, 400, { error: 'Invalid request URL' }); }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
  if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { app: appId, providers: Object.keys(providers) });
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
server.on('error', error => {
  if (error.code !== 'EADDRINUSE') { console.error(error.message); process.exitCode = 1; return; }
  const candidate = port;
  const request = http.get(`http://127.0.0.1:${candidate}/api/health`, { timeout: 1200 }, response => {
    let body = ''; response.on('data', chunk => body += chunk);
    response.on('end', () => {
      try {
        if (JSON.parse(body).app === appId) { if (shouldOpen) openBrowser(`http://127.0.0.1:${candidate}`); return; }
      } catch {}
      retry();
    });
  });
  request.on('error', retry);
  request.on('timeout', () => request.destroy());
  let retried = false;
  function retry() {
    if (retried) return; retried = true;
    if (port >= 8775) { console.error('No available local port between 8765 and 8775.'); process.exitCode = 1; return; }
    port++; server.listen(port, '127.0.0.1');
  }
});
server.on('listening', () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`Token Pulse: ${url}`);
  if (shouldOpen) openBrowser(url);
});
// Keep numeric history while the browser tab is closed as well.
setInterval(() => {
  for (const [name, usageStore] of [['Codex', store], ['Claude', claudeStore], ['Antigravity', antigravityStore]]) {
    try { usageStore.scan(); } catch (error) { console.error(`${name} usage scan failed: ${error.message}`); }
  }
}, 10000).unref();
server.listen(port, '127.0.0.1');
