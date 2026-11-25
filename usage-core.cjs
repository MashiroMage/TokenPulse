'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { readMetadata } = require('./metadata.cjs');
const { normalizeProvider } = require('./pricing.js');

const FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
const dateFormatters = new Map();
const blank = () => Object.fromEntries(FIELDS.map(k => [k, 0]));
const isTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
function normalize(value) {
  return Object.fromEntries(FIELDS.map(k => [k, Math.max(0, Number(value?.[k]) || 0)]));
}
function add(target, value) {
  for (const key of FIELDS) target[key] += value[key] || 0;
  return target;
}
function difference(current, previous, last = null, previousLast = null) {
  if (!previous) return { value: current, reset: false, correction: false };
  // A revised last request changes the cumulative counters by exactly the same
  // amounts. Keep its signed adjustment instead of replaying lifetime usage.
  // A new segment starting at last_token_usage still counts as a genuine reset.
  const correction = Boolean(last && previousLast
    && FIELDS.some(k => current[k] < previous[k])
    && FIELDS.some(k => current[k] !== last[k])
    && FIELDS.every(k => current[k] - previous[k] === last[k] - previousLast[k]));
  const reset = !correction && (current.input_tokens < previous.input_tokens || current.output_tokens < previous.output_tokens);
  return { value: reset ? current : Object.fromEntries(FIELDS.map(k => [k, correction ? current[k] - previous[k] : Math.max(0, current[k] - previous[k])])), reset, correction };
}
function dateKey(timestamp, timeZone) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  if (!dateFormatters.has(timeZone)) dateFormatters.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  return dateFormatters.get(timeZone).format(date);
}
function filesUnder(folder) {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(folder, entry.name);
      return entry.isDirectory() ? filesUnder(file) : entry.isFile() && entry.name.endsWith('.jsonl') ? [file] : [];
    });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
function newFileState(file) {
  const fallbackId = path.basename(file).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0] || path.basename(file);
  return { offset: 0, carry: Buffer.alloc(0), model: '未知模型', metadata: { id: fallbackId }, snapshots: [], malformed: 0 };
}
function consumeLine(state, line) {
  // Ignore conversation bodies; retain only identity, model and usage fields.
  if (!/"type"\s*:\s*"(?:session_meta|turn_context|token_count)"/.test(line)) return;
  let entry;
  try { entry = JSON.parse(line); } catch { state.malformed++; return; }
  const payload = entry.payload || {};
  if (entry.type === 'session_meta') {
    state.metadata = {
      id: payload.id || payload.session_id || state.metadata.id,
      parentId: payload.parent_thread_id || payload.source?.subagent?.thread_spawn?.parent_thread_id || null,
      startedAt: isTimestamp(payload.timestamp) ? payload.timestamp : isTimestamp(entry.timestamp) ? entry.timestamp : null,
      cwd: payload.cwd || '', provider: normalizeProvider(payload.model_provider),
      nickname: payload.agent_nickname || payload.agent_path || '',
    };
  } else if (entry.type === 'turn_context') {
    if (payload.model) state.model = payload.model;
  } else if (entry.type === 'event_msg' && payload.type === 'token_count' && payload.info) {
    const info = payload.info;
    if (!info.total_token_usage && !info.last_token_usage) return;
    if (!isTimestamp(entry.timestamp)) { state.malformed++; return; }
    state.snapshots.push({ timestamp: entry.timestamp, ordinal: entry.ordinal ?? null, model: state.model,
      total: info.total_token_usage ? normalize(info.total_token_usage) : null,
      last: info.last_token_usage ? normalize(info.last_token_usage) : null });
  }
}
function updateFile(file, state, parseLine = consumeLine, createState = newFileState) {
  const stat = fs.statSync(file);
  if (stat.size < state.offset) state = createState(file);
  if (stat.size === state.offset) return state;
  const fd = fs.openSync(file, 'r');
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  try {
    while (state.offset < stat.size) {
      const size = fs.readSync(fd, chunk, 0, Math.min(chunk.length, stat.size - state.offset), state.offset);
      if (!size) break;
      state.offset += size;
      const data = Buffer.concat([state.carry, chunk.subarray(0, size)]);
      let start = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, start)) {
        parseLine(state, data.subarray(start, end).toString('utf8'));
        start = end + 1;
      }
      state.carry = Buffer.from(data.subarray(start));
    }
  } finally { fs.closeSync(fd); }
  return state;
}
function signature(snapshot) {
  return JSON.stringify([snapshot.timestamp, snapshot.ordinal, snapshot.total, snapshot.last]);
}
function summarize(states, titles, timeZone, knownDuplicateOwners = new Map()) {
  const sessions = new Map();
  let malformed = 0;
  for (const state of states) {
    malformed += state.malformed;
    const meta = state.metadata;
    let session = sessions.get(meta.id);
    if (!session) {
      session = { ...meta, title: titles.get(meta.id) || meta.nickname || `任务 ${meta.id.slice(0, 8)}`, snapshots: new Map() };
      sessions.set(meta.id, session);
    }
    for (const snapshot of state.snapshots) session.snapshots.set(signature(snapshot), snapshot);
  }
  // Forks can copy earlier history: assign identical usage records to their original session.
  const owners = new Map(knownDuplicateOwners);
  const ordered = [...sessions.values()].sort((a, b) => (a.startedAt || '').localeCompare(b.startedAt || ''));
  for (const session of ordered) for (const key of session.snapshots.keys()) {
    if (!owners.has(key)) owners.set(key, session.id);
    else if (owners.get(key) !== session.id) knownDuplicateOwners.set(key, owners.get(key));
  }
  let duplicates = 0, resets = 0, corrections = 0, missing = 0;
  const result = [];
  for (const session of ordered) {
    let previous = null, previousLast = null, previousBucket = null;
    const buckets = new Map();
    let latestAt = null, records = 0, estimatedRecords = 0;
    for (const [key, snapshot] of [...session.snapshots.entries()].sort((a, b) => a[1].timestamp.localeCompare(b[1].timestamp))) {
      let delta, correction = false;
      if (snapshot.total) {
        const diff = difference(snapshot.total, previous, snapshot.last, previousLast);
        previous = snapshot.total;
        previousLast = snapshot.last;
        delta = diff.value;
        if (diff.reset) resets++;
        correction = diff.correction;
      } else { delta = snapshot.last; estimatedRecords++; }
      if (owners.get(key) !== session.id) { duplicates++; previousBucket = null; continue; }
      if (!delta || !FIELDS.some(k => delta[k] !== 0)) continue;
      const day = dateKey(snapshot.timestamp, timeZone);
      if (!day) continue;
      let bucket;
      if (correction) {
        // Attribute revisions to the original date/model, even across midnight
        // or a model switch. Copied history has no contribution to revise here.
        if (!previousBucket) continue;
        bucket = previousBucket;
        for (const field of FIELDS) bucket[field] = Math.max(0, bucket[field] + delta[field]);
        corrections++;
      } else {
        const bucketId = `${day}|${snapshot.model}`;
        if (!buckets.has(bucketId)) buckets.set(bucketId, { day, model: snapshot.model, ...blank(), updates: 0, latestAt: snapshot.timestamp });
        bucket = buckets.get(bucketId);
        add(bucket, delta);
      }
      if (snapshot.total) previousBucket = bucket;
      bucket.updates++;
      bucket.latestAt = snapshot.timestamp;
      latestAt = snapshot.timestamp;
      records++;
    }
    if (!records) missing++;
    const { snapshots, ...metadata } = session;
    result.push({ ...metadata, latestAt, records, estimatedRecords, buckets: [...buckets.values()] });
  }
  return { sessions: result, diagnostics: { malformed, duplicateSnapshots: duplicates, counterResets: resets, counterCorrections: corrections, sessionsWithoutUsage: missing } };
}
class UsageStore {
  constructor(root = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), timeZone = 'Asia/Singapore', historyPath = null) {
    this.root = root; this.timeZone = timeZone; this.states = new Map(); this.cached = null; this.scannedAt = 0;
    this.historyPath = historyPath; this.history = new Map(); this.historyContent = ''; this.lastHistoryWrite = 0; this.duplicateOwners = new Map();
    if (historyPath) {
      try {
        const saved = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
        if (saved.version === 1 && saved.source === root && saved.timeZone === timeZone) {
          for (const session of saved.sessions || []) if (session.id && Array.isArray(session.buckets)) this.history.set(session.id, { ...session, provider: normalizeProvider(session.provider) });
          this.duplicateOwners = new Map(saved.duplicateOwners || []);
        }
      } catch (error) { if (error.code !== 'ENOENT') this.historyLoadError = '本地用量快照读取失败'; }
    }
  }
  scan(force = false) {
    if (!force && this.cached && Date.now() - this.scannedAt < 1800) return this.cached;
    const errors = [];
    const files = ['sessions', 'archived_sessions'].flatMap(folder => {
      const source = path.join(this.root, folder);
      try { return filesUnder(source); }
      catch (error) {
        errors.push(`${folder}: ${error.code || error.message}`);
        return [...this.states.keys()].filter(file => file.startsWith(source + path.sep));
      }
    });
    for (const file of files) {
      try { this.states.set(file, updateFile(file, this.states.get(file) || newFileState(file))); }
      catch (error) { errors.push(`${path.basename(file)}: ${error.code || error.message}`); }
    }
    const present = new Set(files);
    for (const file of this.states.keys()) if (!present.has(file)) this.states.delete(file);
    const titles = new Map();
    try {
      for (const line of fs.readFileSync(path.join(this.root, 'session_index.jsonl'), 'utf8').split('\n')) {
        try { const item = JSON.parse(line); if (item.id && item.thread_name) titles.set(item.id, item.thread_name); } catch {}
      }
    } catch (error) { if (error.code !== 'ENOENT') errors.push(`session_index: ${error.code}`); }
    const summary = summarize(this.states.values(), titles, this.timeZone, this.duplicateOwners);
    const liveIds = new Set(summary.sessions.map(session => session.id));
    for (const session of summary.sessions) {
      session.usageSource = 'log';
      if (session.records) this.history.set(session.id, session);
    }
    for (const [id, saved] of this.history) if (!liveIds.has(id)) summary.sessions.push({ ...saved, usageSource: 'saved' });
    const metadata = readMetadata(this.root, new Set(summary.sessions.map(session => session.id)));
    for (const row of metadata.retainedSummaries) row.provider = normalizeProvider(row.provider);
    const identities = new Map(metadata.identities.map(identity => [identity.id, identity]));
    for (const session of summary.sessions) {
      const identity = identities.get(session.id);
      if (identity) { session.title = titles.get(session.id) || identity.title || session.title; session.parentId ||= identity.parentId; }
    }
    if (this.historyLoadError) errors.push(this.historyLoadError);
    if (this.historyPath && Date.now() - this.lastHistoryWrite > 10000) {
      try {
        const content = JSON.stringify({ version: 1, source: this.root, timeZone: this.timeZone, sessions: [...this.history.values()], duplicateOwners: [...this.duplicateOwners] });
        if (content !== this.historyContent) {
          fs.mkdirSync(path.dirname(this.historyPath), { recursive: true });
          fs.writeFileSync(`${this.historyPath}.tmp`, content, 'utf8');
          fs.renameSync(`${this.historyPath}.tmp`, this.historyPath);
          this.historyContent = content;
        }
        this.lastHistoryWrite = Date.now();
      } catch (error) { errors.push(`用量快照保存失败：${error.code || error.message}`); }
    }
    this.scannedAt = Date.now();
    this.cached = { ...summary, ...metadata,
      scannedAt: new Date().toISOString(), timeZone: this.timeZone, today: dateKey(new Date(), this.timeZone),
      source: this.root, files: files.length, errors, snapshotPath: this.historyPath,
      savedSessionCount: summary.sessions.filter(session => session.usageSource === 'saved').length };
    return this.cached;
  }
}
module.exports = { UsageStore, summarize, normalize, difference, dateKey, blank, consumeLine, newFileState, updateFile, filesUnder };
