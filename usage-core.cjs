'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { readMetadata } = require('./metadata.cjs');
const { normalizeProvider } = require('./pricing.js');

const FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
const dateFormatters = new Map(), dayCaches = new Map(), signatures = new WeakMap();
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
  const time = new Date(timestamp).getTime();
  if (!Number.isFinite(time)) return null;
  // Intl formatting dominates large scans. Modern UTC offsets are whole minutes, so the
  // local calendar day is constant within a UTC minute and can be memoized per minute.
  const minute = Math.floor(time / 60000);
  let cache = dayCaches.get(timeZone);
  if (!cache) dayCaches.set(timeZone, cache = new Map());
  let day = cache.get(minute);
  if (day === undefined) {
    if (!dateFormatters.has(timeZone)) dateFormatters.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
    if (cache.size >= 200000) cache.clear();
    day = dateFormatters.get(timeZone).format(time);
    cache.set(minute, day);
  }
  return day;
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
  return { offset: 0, carry: Buffer.alloc(0), model: '未知模型', metadata: { id: fallbackId }, hasSessionMeta: false,
    subagentHistoryStart: null, historyBaseOrdinal: null, pendingUsage: null, compaction: null, snapshots: [], malformed: 0 };
}
function consumeLine(state, line) {
  // Ignore conversation bodies; retain only identity, model and usage fields.
  if (!/"type"\s*:\s*"(?:session_meta|turn_context|token_count|token_usage_record|compacted)"/.test(line)) return;
  let entry;
  try { entry = JSON.parse(line); } catch { state.malformed++; return; }
  const payload = entry.payload || {};
  if (entry.type === 'session_meta') {
    if (state.hasSessionMeta) return;
    const id = payload.id || payload.session_id;
    state.hasSessionMeta = Boolean(id);
    if (Number.isSafeInteger(payload.subagent_history_start_ordinal) && payload.subagent_history_start_ordinal >= 0) {
      state.subagentHistoryStart = payload.subagent_history_start_ordinal;
    }
    const base = payload.history_base?.end_ordinal_exclusive;
    if (Number.isSafeInteger(base) && base > 0) state.historyBaseOrdinal = base;
    state.metadata = {
      id: id || state.metadata.id,
      parentId: payload.parent_thread_id || payload.source?.subagent?.thread_spawn?.parent_thread_id || null,
      startedAt: isTimestamp(payload.timestamp) ? payload.timestamp : isTimestamp(entry.timestamp) ? entry.timestamp : null,
      cwd: payload.cwd || '', provider: normalizeProvider(payload.model_provider),
      nickname: payload.agent_nickname || payload.agent_path || '',
    };
    return;
  }
  if (state.subagentHistoryStart !== null && Number.isSafeInteger(entry.ordinal) && entry.ordinal < state.subagentHistoryStart) return;
  if (entry.type === 'turn_context') {
    if (payload.model) state.model = payload.model;
  } else if (entry.type === 'token_usage_record') {
    state.compaction = null;
    state.pendingUsage = payload.usage && isTimestamp(entry.timestamp)
      ? { timestamp: entry.timestamp, ordinal: entry.ordinal, model: payload.model || state.model, usage: normalize(payload.usage) } : null;
  } else if (entry.type === 'compacted') {
    const usage = state.pendingUsage;
    state.compaction = usage && (!Number.isSafeInteger(usage.ordinal) || !Number.isSafeInteger(entry.ordinal)
      || entry.ordinal === usage.ordinal + 1) ? usage : null;
    state.pendingUsage = null;
  } else if (entry.type === 'event_msg' && payload.type === 'token_count') {
    const info = payload.info;
    const compaction = state.compaction;
    state.pendingUsage = state.compaction = null;
    if (!info?.total_token_usage && !info?.last_token_usage) return;
    if (!isTimestamp(entry.timestamp)) { state.malformed++; return; }
    state.snapshots.push({ timestamp: entry.timestamp, ordinal: entry.ordinal ?? null, model: state.model,
      total: info.total_token_usage ? normalize(info.total_token_usage) : null,
      last: info.last_token_usage ? normalize(info.last_token_usage) : null,
      ...(state.historyBaseOrdinal !== null ? { branchStart: state.snapshots[0]?.timestamp || entry.timestamp,
        historyBaseOrdinal: state.historyBaseOrdinal } : {}),
      ...(compaction ? { compaction } : {}) });
  }
}
function sameFile(left, right) {
  return left && left.dev === right.dev && left.ino === right.ino && left.birthtimeNs === right.birthtimeNs;
}
function cursorHash(fd, offset) {
  const tail = Buffer.allocUnsafe(Math.min(offset, 4096));
  const bytes = fs.readSync(fd, tail, 0, tail.length, offset - tail.length);
  return createHash('sha256').update(tail.subarray(0, bytes)).digest('hex');
}
function updateFile(file, state, parseLine = consumeLine, createState = newFileState) {
  const observed = fs.statSync(file, { bigint: true });
  if (sameFile(state.fileStat, observed) && observed.size === BigInt(state.offset)
    && state.fileStat.mtimeNs === observed.mtimeNs && state.fileStat.ctimeNs === observed.ctimeNs) return state;
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    const fileSize = Number(stat.size);
    if (state.offset && (!sameFile(state.fileStat, stat) || fileSize <= state.offset || cursorHash(fd, state.offset) !== state.cursorHash)) {
      state = createState(file);
    }
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    while (state.offset < fileSize) {
      const size = fs.readSync(fd, chunk, 0, Math.min(chunk.length, fileSize - state.offset), state.offset);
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
    state.fileStat = stat;
    state.cursorHash = cursorHash(fd, state.offset);
  } finally { fs.closeSync(fd); }
  return state;
}
function signature(snapshot) {
  // Snapshots are immutable once parsed or loaded, so cache their identity strings.
  let value = signatures.get(snapshot);
  if (value === undefined) {
    value = JSON.stringify([snapshot.timestamp, snapshot.ordinal, snapshot.total, snapshot.last]);
    signatures.set(snapshot, value);
  }
  return value;
}
function snapshotKey(snapshot) {
  return Number.isSafeInteger(snapshot.ordinal) ? JSON.stringify([snapshot.timestamp, snapshot.ordinal]) : signature(snapshot);
}
function branchBaseline(snapshot, priorTotals) {
  const eligible = row => Number.isSafeInteger(row.ordinal) && row.ordinal < snapshot.historyBaseOrdinal;
  const latest = priorTotals.findLast(eligible);
  if (!latest || !snapshot.last || !snapshot.total) return latest?.total;
  const matching = priorTotals.findLast(row => eligible(row)
    && FIELDS.every(field => row.total[field] + snapshot.last[field] === snapshot.total[field]));
  return (matching || latest).total;
}
function summarize(states, titles, timeZone, knownDuplicateOwners = new Map(), savedSnapshots = new Map()) {
  const sessions = new Map(savedSnapshots), liveIds = new Set();
  let malformed = 0;
  for (const state of states) {
    malformed += state.malformed;
    const meta = state.metadata;
    let session = sessions.get(meta.id);
    if (!liveIds.has(meta.id)) {
      const savedMeta = session?.metadata;
      const startedAt = [savedMeta?.startedAt, meta.startedAt].filter(Boolean).sort()[0] || null;
      session = { metadata: { ...savedMeta, ...meta, startedAt }, snapshots: session?.snapshots || new Map() };
      sessions.set(meta.id, session);
      liveIds.add(meta.id);
    }
    for (const snapshot of state.snapshots) session.snapshots.set(snapshotKey(snapshot), snapshot);
    if (session.snapshots.size) savedSnapshots.set(meta.id, session);
  }
  // Forks can copy earlier history: assign identical usage records to their original session.
  const owners = new Map(knownDuplicateOwners);
  const ordered = [...sessions.values()].sort((a, b) => (a.metadata.startedAt || '').localeCompare(b.metadata.startedAt || ''));
  for (const { metadata: { id }, snapshots } of ordered) for (const snapshot of snapshots.values()) {
    const key = signature(snapshot);
    if (!owners.has(key)) owners.set(key, id);
    else if (owners.get(key) !== id) knownDuplicateOwners.set(key, owners.get(key));
  }
  let duplicates = 0, resets = 0, corrections = 0, missing = 0;
  const result = [];
  for (const { metadata, snapshots } of ordered) {
    const buckets = new Map(), branches = new Map(), priorTotals = [];
    let latestAt = null, records = 0, estimatedRecords = 0;
    for (const snapshot of [...snapshots.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp)
      || (Number.isSafeInteger(a.ordinal) && Number.isSafeInteger(b.ordinal) ? a.ordinal - b.ordinal : 0))) {
      const key = snapshot.branchStart || '';
      if (!branches.has(key)) {
        const previous = key ? branchBaseline(snapshot, priorTotals) : null;
        branches.set(key, { previous, previousLast: null, previousBucket: null, pending: [] });
      }
      const branch = branches.get(key);
      let timestamp = snapshot.timestamp, model = snapshot.model;
      let delta, estimate, correction = false, compaction = false;
      if (snapshot.total) {
        const unanchored = key && !branch.previous && priorTotals.length > 0;
        const previous = unanchored && !snapshot.last ? priorTotals.at(-1).total : branch.previous;
        const diff = difference(snapshot.total, previous, snapshot.last, branch.previousLast);
        priorTotals.push(snapshot);
        compaction = snapshot.compaction && (unanchored || FIELDS.every(field => diff.value[field] === 0));
        branch.previous = snapshot.total;
        if (!compaction) branch.previousLast = snapshot.last;
        delta = { ...(unanchored && snapshot.last ? snapshot.last : diff.value) };
        if (diff.reset) resets++;
        correction = diff.correction;
        if (!correction && branch.pending.length) {
          if (!diff.reset && !unanchored) {
            for (const item of branch.pending) {
              let confirmedAny = false;
              for (const field of FIELDS) {
                const confirmed = Math.min(delta[field], item.usage[field]);
                delta[field] -= confirmed;
                if (item.bucket) item.bucket[field] -= item.usage[field] - confirmed;
                confirmedAny ||= confirmed > 0;
              }
              if (confirmedAny) branch.previousBucket = item.bucket;
            }
          }
          branch.pending.length = 0;
        }
        if (compaction) {
          ({ timestamp, model, usage: delta } = snapshot.compaction);
        }
      } else {
        delta = snapshot.last;
        estimate = { usage: delta, bucket: null };
        branch.pending.push(estimate);
        estimatedRecords++;
      }
      if (owners.get(signature(snapshot)) !== metadata.id) { duplicates++; branch.previousBucket = null; continue; }
      if (!delta || !FIELDS.some(k => delta[k] !== 0)) continue;
      const day = dateKey(timestamp, timeZone);
      if (!day) continue;
      let bucket;
      if (correction) {
        // Attribute revisions to the original date/model, even across midnight
        // or a model switch. Copied history has no contribution to revise here.
        if (!branch.previousBucket) continue;
        bucket = branch.previousBucket;
        for (const field of FIELDS) bucket[field] = Math.max(0, bucket[field] + delta[field]);
        corrections++;
      } else {
        const bucketId = `${day}|${model}`;
        if (!buckets.has(bucketId)) buckets.set(bucketId, { day, model, ...blank(), updates: 0, latestAt: timestamp });
        bucket = buckets.get(bucketId);
        add(bucket, delta);
      }
      if (snapshot.total && !compaction) branch.previousBucket = bucket;
      if (estimate) estimate.bucket = bucket;
      bucket.updates++;
      bucket.latestAt = timestamp;
      latestAt = timestamp;
      records++;
    }
    if (!records) missing++;
    const title = titles.get(metadata.id) || metadata.nickname || metadata.title || `任务 ${metadata.id.slice(0, 8)}`;
    result.push({ ...metadata, title, latestAt, records, estimatedRecords, buckets: [...buckets.values()],
      usageSource: liveIds.has(metadata.id) ? 'log' : 'saved' });
  }
  return { sessions: result, diagnostics: { malformed, duplicateSnapshots: duplicates, counterResets: resets, counterCorrections: corrections, sessionsWithoutUsage: missing } };
}
class UsageStore {
  constructor(root = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), timeZone = 'Asia/Singapore', historyPath = null) {
    this.root = root; this.timeZone = timeZone; this.states = new Map(); this.cached = null; this.scannedAt = 0;
    this.historyPath = historyPath; this.history = new Map(); this.savedSnapshots = new Map();
    this.historyContent = ''; this.lastHistoryWrite = 0; this.duplicateOwners = new Map();
    if (historyPath) {
      try {
        const saved = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
        if ((saved.version === 1 || saved.version === 2) && saved.source === root && saved.timeZone === timeZone) {
          for (const session of saved.sessions || []) if (session.id && Array.isArray(session.buckets)) {
            const { snapshots, ...details } = session;
            details.provider = normalizeProvider(details.provider);
            this.history.set(details.id, details);
            if (saved.version === 2 && Array.isArray(snapshots) && snapshots.length) {
              const { id, parentId, startedAt, cwd, provider, nickname, title } = details;
              this.savedSnapshots.set(id, { metadata: { id, parentId, startedAt, cwd, provider, nickname, title },
                snapshots: new Map(snapshots.map(snapshot => [snapshotKey(snapshot), snapshot])) });
            }
          }
          this.duplicateOwners = new Map(saved.duplicateOwners || []);
        }
      } catch (error) { if (error.code !== 'ENOENT') this.historyLoadError = 'Failed to read local usage snapshot'; }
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
    const summary = summarize(this.states.values(), titles, this.timeZone, this.duplicateOwners, this.savedSnapshots);
    const detailedIds = new Set(summary.sessions.map(session => session.id));
    for (const session of summary.sessions) {
      if (session.records || this.savedSnapshots.has(session.id)) this.history.set(session.id, session);
    }
    for (const [id, saved] of this.history) if (!detailedIds.has(id)) {
      summary.sessions.push({ ...saved, usageSource: 'saved' });
      detailedIds.add(id);
    }
    const metadata = readMetadata(this.root, detailedIds);
    for (const row of metadata.retainedSummaries) row.provider = normalizeProvider(row.provider);
    const identities = new Map(metadata.identities.map(identity => [identity.id, identity]));
    for (const session of summary.sessions) {
      const identity = identities.get(session.id);
      if (identity) { session.title = titles.get(session.id) || identity.title || session.title; session.parentId ||= identity.parentId; }
    }
    if (this.historyLoadError) errors.push(this.historyLoadError);
    if (this.historyPath && Date.now() - this.lastHistoryWrite > 10000) {
      try {
        const sessions = [...this.history.values()].map(session => {
          const saved = this.savedSnapshots.get(session.id);
          return saved ? { ...session, snapshots: [...saved.snapshots.values()] } : session;
        });
        const content = JSON.stringify({ version: 2, source: this.root, timeZone: this.timeZone, sessions, duplicateOwners: [...this.duplicateOwners] });
        if (content !== this.historyContent) {
          fs.mkdirSync(path.dirname(this.historyPath), { recursive: true });
          fs.writeFileSync(`${this.historyPath}.tmp`, content, 'utf8');
          fs.renameSync(`${this.historyPath}.tmp`, this.historyPath);
          this.historyContent = content;
        }
        this.lastHistoryWrite = Date.now();
      } catch (error) { errors.push(`Failed to save usage snapshot: ${error.code || error.message}`); }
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
