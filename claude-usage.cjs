'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { dateKey, updateFile, filesUnder } = require('./usage-core.cjs');
const { desktopDataRoots, desktopProjects, readDesktopUsage } = require('./claude-desktop.cjs');

const FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'cache_write_1h_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
const blank = () => Object.fromEntries(FIELDS.map(key => [key, 0]));
const count = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
function normalizeUsage(usage) {
  const oneHour = count(usage.cache_creation?.ephemeral_1h_input_tokens);
  const written = Math.max(count(usage.cache_creation_input_tokens), count(usage.cache_creation?.ephemeral_5m_input_tokens) + oneHour);
  const read = count(usage.cache_read_input_tokens);
  return { input_tokens: count(usage.input_tokens) + read + written, cached_input_tokens: read,
    cache_write_input_tokens: written, cache_write_1h_input_tokens: oneHour,
    output_tokens: count(usage.output_tokens), reasoning_output_tokens: 0 };
}
function newClaudeState(file) {
  const name = path.basename(file, '.jsonl');
  const nestedAgent = path.basename(path.dirname(file)) === 'subagents';
  const agent = nestedAgent || name.startsWith('agent-');
  const parentId = nestedAgent ? path.basename(path.dirname(path.dirname(file))) : null;
  return { offset: 0, carry: Buffer.alloc(0), malformed: 0, requests: new Map(), agentName: name, metadata: {
    id: agent ? `${parentId || 'legacy'}:${name}` : name, parentId, agent, cwd: '', provider: 'Claude Code',
  } };
}
function mergeRequest(previous, current) {
  if (!previous) return current;
  // A single assistant response may be logged once per content block or streaming update.
  // Each usage field is a snapshot of that response, never another billable request.
  const usage = Object.fromEntries(FIELDS.map(key => [key, Math.max(previous.usage[key] || 0, current.usage[key] || 0)]));
  usage.input_tokens = Math.max(usage.input_tokens, usage.cached_input_tokens + usage.cache_write_input_tokens);
  return { ...current, timestamp: previous.timestamp < current.timestamp ? previous.timestamp : current.timestamp, usage };
}
function consumeClaudeLine(state, line) {
  if (!line.trim()) return;
  // Parse only usage and session metadata. Never retain message content or tool results.
  if (!/"(?:type|sessionId|cwd)"\s*:/.test(line)) return;
  let entry;
  try { entry = JSON.parse(line); } catch { state.malformed++; return; }
  if (!entry || typeof entry !== 'object') { state.malformed++; return; }
  const meta = state.metadata;
  if (entry.sessionId) {
    if (meta.agent) {
      meta.parentId ||= entry.sessionId;
      meta.id = `${meta.parentId}:${state.agentName}`;
    } else meta.id = entry.sessionId;
  }
  if (typeof entry.cwd === 'string') meta.cwd = entry.cwd;
  if (typeof entry.timestamp === 'string' && Number.isFinite(Date.parse(entry.timestamp))) {
    if (!meta.startedAt || entry.timestamp < meta.startedAt) meta.startedAt = entry.timestamp;
  }
  if (entry.type === 'custom-title' && typeof entry.customTitle === 'string') meta.customTitle = entry.customTitle;
  if (entry.type === 'summary' && typeof entry.summary === 'string') meta.summary = entry.summary;
  const message = entry.message;
  if (entry.type !== 'assistant' || !message?.usage || message.model === '<synthetic>') return;
  if (!Number.isFinite(Date.parse(entry.timestamp))) return;
  const key = message.id ? `message:${message.id}` : entry.requestId ? `request:${entry.requestId}` : entry.uuid ? `uuid:${entry.uuid}` : null;
  if (!key) { state.malformed++; return; }
  const request = { key, timestamp: entry.timestamp, model: message.model || '未知模型', usage: normalizeUsage(message.usage) };
  state.requests.set(key, mergeRequest(state.requests.get(key), request));
}
function readTitles(projects, errors) {
  const titles = new Map();
  let folders;
  try { folders = fs.readdirSync(projects, { withFileTypes: true }).filter(entry => entry.isDirectory()); }
  catch (error) { if (error.code !== 'ENOENT') errors.push(`projects: ${error.code}`); return titles; }
  for (const folder of folders) {
    try {
      const index = JSON.parse(fs.readFileSync(path.join(projects, folder.name, 'sessions-index.json'), 'utf8'));
      for (const entry of index.entries || []) if (entry.sessionId) titles.set(entry.sessionId, {
        title: entry.customTitle || entry.summary || '', cwd: entry.projectPath || '',
        startedAt: Number.isFinite(Date.parse(entry.created)) ? entry.created : null,
      });
    } catch (error) { if (error.code !== 'ENOENT') errors.push(`sessions-index: ${error.code || 'invalid format'}`); }
  }
  return titles;
}
class ClaudeUsageStore {
  constructor(root = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), timeZone = 'Asia/Singapore', historyPath = null, options = {}) {
    this.root = path.resolve(root); this.timeZone = timeZone; this.historyPath = historyPath;
    this.desktopRoots = options.desktopRoots || (arguments[0] == null ? desktopDataRoots() : []);
    this.states = new Map(); this.history = new Map(); this.scannedAt = 0; this.cached = null;
    this.historyContent = ''; this.lastHistoryWrite = 0;
    if (historyPath) {
      try {
        const saved = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
        if (saved.version === 1 && saved.source === this.root && saved.timeZone === timeZone) {
          for (const session of saved.sessions || []) if (session.id && Array.isArray(session.requests)) {
            this.history.set(session.id, { metadata: session.metadata, requests: new Map(session.requests.map(request => [request.key, request])) });
          }
        }
      } catch (error) { if (error.code !== 'ENOENT') this.historyLoadError = 'Failed to read local Claude usage snapshot'; }
    }
  }
  scan(force = false) {
    if (!force && this.cached && Date.now() - this.scannedAt < 1800) return this.cached;
    const projects = [...new Set([path.join(this.root, 'projects'), ...desktopProjects(this.desktopRoots)])], errors = [];
    const files = [...new Set(projects.flatMap(folder => {
      try { return filesUnder(folder); }
      catch (error) {
        errors.push(`projects: ${error.code || error.message}`);
        return [...this.states.keys()].filter(file => file.startsWith(folder + path.sep));
      }
    }))], liveIds = new Set();
    for (const file of files) {
      try {
        const state = updateFile(file, this.states.get(file) || newClaudeState(file), consumeClaudeLine, newClaudeState);
        this.states.set(file, state); liveIds.add(state.metadata.id);
        let saved = this.history.get(state.metadata.id);
        if (!saved) { saved = { metadata: {}, requests: new Map() }; this.history.set(state.metadata.id, saved); }
        saved.metadata = { ...saved.metadata, ...state.metadata };
        for (const [key, request] of state.requests) saved.requests.set(key, mergeRequest(saved.requests.get(key), request));
      } catch (error) { errors.push(`${path.basename(file)}: ${error.code || error.message}`); }
    }
    const present = new Set(files);
    for (const file of this.states.keys()) if (!present.has(file)) this.states.delete(file);
    const titles = new Map(projects.flatMap(folder => [...readTitles(folder, errors)])), owners = new Map(), sessions = [];
    let duplicates = 0, missing = 0;
    const ordered = [...this.history].sort(([a, left], [b, right]) =>
      (left.metadata.startedAt || '').localeCompare(right.metadata.startedAt || '') || a.localeCompare(b));
    for (const [id, saved] of ordered) for (const request of saved.requests.values()) {
      if (!Number.isFinite(Date.parse(request.timestamp)) || !(request.usage.input_tokens + request.usage.output_tokens)) continue;
      const owner = owners.get(request.key);
      if (!owner) owners.set(request.key, { id, request });
      else {
        const { timestamp, model } = owner.request;
        owner.request = { ...mergeRequest(owner.request, request), timestamp, model };
        duplicates++;
      }
    }
    for (const [id, saved] of ordered) {
      const meta = saved.metadata, indexed = titles.get(id), buckets = new Map();
      if (indexed?.title) meta.indexedTitle = indexed.title;
      if (!meta.cwd && indexed?.cwd) meta.cwd = indexed.cwd;
      if (!meta.startedAt && indexed?.startedAt) meta.startedAt = indexed.startedAt;
      let records = 0, latestAt = null;
      const requests = [...saved.requests.keys()].map(key => owners.get(key)).filter(owner => owner?.id === id);
      for (const { request } of requests.sort((a, b) => a.request.timestamp.localeCompare(b.request.timestamp))) {
        const day = dateKey(request.timestamp, this.timeZone);
        const key = `${day}|${request.model}`;
        if (!buckets.has(key)) buckets.set(key, { day, model: request.model, ...blank(), updates: 0, latestAt: request.timestamp });
        const bucket = buckets.get(key);
        for (const field of FIELDS) bucket[field] += request.usage[field] || 0;
        bucket.updates++; bucket.latestAt = request.timestamp; latestAt = request.timestamp; records++;
      }
      if (!records) missing++;
      const cwd = meta.cwd || indexed?.cwd || '';
      sessions.push({ id, parentId: meta.parentId, startedAt: meta.startedAt || indexed?.startedAt,
        title: meta.customTitle || meta.indexedTitle || meta.summary || `${meta.agent ? '子代理' : path.basename(cwd) || 'Claude 会话'} · ${id.split(':').at(-1).slice(0, 12)}`,
        cwd, provider: 'Claude Code', latestAt, records, buckets: [...buckets.values()], usageSource: liveIds.has(id) ? 'log' : 'saved' });
    }
    if (this.historyLoadError) errors.push(this.historyLoadError);
    if (this.historyPath && Date.now() - this.lastHistoryWrite > 10000) {
      try {
        const content = JSON.stringify({ version: 1, source: this.root, timeZone: this.timeZone,
          sessions: [...this.history].map(([id, saved]) => ({ id, metadata: saved.metadata, requests: [...saved.requests.values()] })) });
        if (content !== this.historyContent) {
          fs.mkdirSync(path.dirname(this.historyPath), { recursive: true });
          fs.writeFileSync(`${this.historyPath}.tmp`, content, 'utf8');
          fs.renameSync(`${this.historyPath}.tmp`, this.historyPath); this.historyContent = content;
        }
        this.lastHistoryWrite = Date.now();
      } catch (error) { errors.push(`Failed to save Claude usage snapshot: ${error.code || error.message}`); }
    }
    this.scannedAt = Date.now();
    this.cached = { sessions, identities: [], retainedSummaries: [], metadataError: null,
      diagnostics: { malformed: [...this.states.values()].reduce((n, state) => n + state.malformed, 0), duplicateSnapshots: duplicates,
        counterResets: 0, sessionsWithoutUsage: missing },
      scannedAt: new Date().toISOString(), timeZone: this.timeZone, today: dateKey(new Date(), this.timeZone),
      source: this.root, sources: projects, files: files.length, errors, snapshotPath: this.historyPath,
      tokenDetailAvailable: sessions.some(session => session.records > 0), desktopUsage: readDesktopUsage(this.desktopRoots),
      savedSessionCount: sessions.filter(session => session.usageSource === 'saved').length };
    return this.cached;
  }
}
module.exports = { ClaudeUsageStore, normalizeUsage, consumeClaudeLine, newClaudeState };
