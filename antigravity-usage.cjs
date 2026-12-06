'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fileURLToPath } = require('node:url');
const { dateKey, updateFile } = require('./usage-core.cjs');

const FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'cache_write_1h_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
const blank = () => Object.fromEntries(FIELDS.map(key => [key, 0]));
const count = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;

function normalizeAntigravityUsage(entry) {
  const cached = count(entry?.cache_read_tokens);
  const uncached = count(entry?.input_tokens);
  return {
    input_tokens: uncached + cached,
    cached_input_tokens: cached,
    cache_write_input_tokens: 0,
    cache_write_1h_input_tokens: 0,
    output_tokens: count(entry?.output_tokens),
    reasoning_output_tokens: 0,
  };
}

function newAntigravityState(file) {
  // Expected path: <root>/brain/<conversationId>/.system_generated/logs/transcript.jsonl
  const convId = path.basename(path.dirname(path.dirname(path.dirname(file))));
  return {
    offset: 0,
    carry: Buffer.alloc(0),
    malformed: 0,
    steps: new Map(),
    lastModel: null,
    metadata: { id: convId, parentId: null, cwd: '', provider: 'Antigravity' },
  };
}

function mergeStep(previous, current) {
  if (!previous) return current;
  const usage = Object.fromEntries(FIELDS.map(key => [key, Math.max(previous.usage[key] || 0, current.usage[key] || 0)]));
  usage.input_tokens = Math.max(usage.input_tokens, usage.cached_input_tokens);
  return {
    ...current,
    timestamp: previous.timestamp < current.timestamp ? previous.timestamp : current.timestamp,
    usage,
  };
}

function consumeAntigravityLine(state, line) {
  if (!line.trim()) return;
  // Parse only usage and step timing metadata. Never retain prompts, thinking, or tool outputs.
  if (!/"(?:type|created_at|input_tokens|output_tokens|cache_read_tokens)"\s*:/.test(line)) return;
  let entry;
  try { entry = JSON.parse(line); } catch { state.malformed++; return; }
  if (!entry || typeof entry !== 'object') { state.malformed++; return; }
  const meta = state.metadata;
  if (typeof entry.created_at === 'string' && Number.isFinite(Date.parse(entry.created_at))) {
    if (!meta.startedAt || entry.created_at < meta.startedAt) meta.startedAt = entry.created_at;
  }
  if (typeof entry.model === 'string' && entry.model) state.lastModel = entry.model;
  const hasUsage = entry.input_tokens != null || entry.output_tokens != null || entry.cache_read_tokens != null;
  if (!hasUsage || !Number.isFinite(Date.parse(entry.created_at))) return;
  const usage = normalizeAntigravityUsage(entry);
  if (!(usage.input_tokens + usage.output_tokens)) return;
  const key = entry.step_index != null
    ? `step:${entry.step_index}`
    : `time:${entry.created_at}:${entry.model || ''}`;
  // CHECKPOINT (context compaction) steps report usage without a model ID; they run on
  // the conversation's current model, so attribute them to the most recent one seen.
  const step = { key, timestamp: entry.created_at, model: entry.model || state.lastModel || '未知模型', usage };
  state.steps.set(key, mergeStep(state.steps.get(key), step));
}

function findTranscriptFiles(brainDir) {
  const files = [];
  let entries;
  try { entries = fs.readdirSync(brainDir, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return files; throw error; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
    try {
      if (fs.statSync(candidate).isFile()) files.push(candidate);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return files;
}

function parseWorkspaceUri(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let first = '';
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && typeof parsed[0] === 'string') first = parsed[0];
  } catch {
    first = raw;
  }
  if (!first) return '';
  if (first.startsWith('file://')) {
    try { return fileURLToPath(first); } catch {}
  }
  return first;
}

function parsePbtxtTitle(content) {
  const match = content.match(/(?:^|\s)title\s*:\s*("(?:\\.|[^"\\])*")/);
  if (!match) return '';
  try { return JSON.parse(match[1]); } catch { return ''; }
}

function readAnnotations(annotationsDir, errors) {
  const titles = new Map();
  let entries;
  try { entries = fs.readdirSync(annotationsDir, { withFileTypes: true }); }
  catch (error) { if (error.code !== 'ENOENT') errors.push(`annotations: ${error.code || error.message}`); return titles; }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.pbtxt')) continue;
    const id = entry.name.slice(0, -6);
    try {
      const title = parsePbtxtTitle(fs.readFileSync(path.join(annotationsDir, entry.name), 'utf8'));
      if (title) titles.set(id, title);
    } catch (error) {
      if (error.code !== 'ENOENT') errors.push(`annotation ${entry.name}: ${error.code || error.message}`);
    }
  }
  return titles;
}

function readSummariesMetadata(root) {
  const empty = { byId: new Map(), identities: [], metadataError: null };
  const dbPath = path.join(root, 'conversation_summaries.db');
  if (!fs.existsSync(dbPath)) return empty;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbPath, { readOnly: true });
    const parents = new Map();
    try {
      for (const row of db.prepare('SELECT conversation_id, parent_id FROM conversation_parents').all()) {
        if (row.conversation_id && row.parent_id) parents.set(row.conversation_id, row.parent_id);
      }
    } catch {}
    const cols = new Set(db.prepare('PRAGMA table_info(conversation_summaries)').all().map(c => c.name));
    const wanted = ['conversation_id', 'title', 'workspace_uris', 'parent_conversation_id', 'agent_name', 'last_user_input_time', 'last_modified_time'];
    const selectCols = wanted.filter(c => cols.has(c));
    if (!selectCols.includes('conversation_id')) return empty;
    const rows = db.prepare(`SELECT ${selectCols.join(', ')} FROM conversation_summaries`).all();
    const byId = new Map();
    const identities = [];
    for (const row of rows) {
      const id = row.conversation_id;
      if (!id) continue;
      const cwd = parseWorkspaceUri(row.workspace_uris);
      const parentId = row.parent_conversation_id || parents.get(id) || null;
      const title = row.title || row.agent_name || '';
      const info = {
        id,
        title,
        cwd,
        parentId,
        startedAt: row.last_user_input_time || row.last_modified_time || null,
      };
      byId.set(id, info);
      identities.push({ id, title: title || `任务 ${id.slice(0, 8)}`, cwd, parentId });
    }
    return { byId, identities, metadataError: null };
  } catch (error) {
    return { ...empty, metadataError: `Failed to read Antigravity conversation summaries: ${error.code || error.message}` };
  } finally {
    db?.close();
  }
}

class AntigravityUsageStore {
  constructor(root = process.env.ANTIGRAVITY_HOME || path.join(os.homedir(), '.gemini', 'antigravity'), timeZone = 'Asia/Singapore', historyPath = null) {
    this.root = path.resolve(root);
    this.timeZone = timeZone;
    this.historyPath = historyPath;
    this.states = new Map();
    this.history = new Map();
    this.scannedAt = 0;
    this.cached = null;
    this.historyContent = '';
    this.lastHistoryWrite = 0;
    if (historyPath) {
      try {
        const saved = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
        if (saved.version === 1 && saved.source === this.root && saved.timeZone === timeZone) {
          for (const session of saved.sessions || []) {
            if (session.id && Array.isArray(session.steps)) {
              this.history.set(session.id, {
                metadata: session.metadata || { id: session.id },
                steps: new Map(session.steps.map(step => [step.key, step])),
              });
            }
          }
        }
      } catch (error) {
        if (error.code !== 'ENOENT') this.historyLoadError = 'Failed to read local Antigravity usage snapshot';
      }
    }
  }

  scan(force = false) {
    if (!force && this.cached && Date.now() - this.scannedAt < 1800) return this.cached;
    const brainDir = path.join(this.root, 'brain');
    const errors = [];
    let files = [];
    try { files = findTranscriptFiles(brainDir); }
    catch (error) { errors.push(`brain: ${error.code || error.message}`); }

    const liveIds = new Set();
    for (const file of files) {
      try {
        const state = updateFile(file, this.states.get(file) || newAntigravityState(file), consumeAntigravityLine, newAntigravityState);
        this.states.set(file, state);
        liveIds.add(state.metadata.id);
        let saved = this.history.get(state.metadata.id);
        if (!saved) { saved = { metadata: {}, steps: new Map() }; this.history.set(state.metadata.id, saved); }
        saved.metadata = { ...saved.metadata, ...state.metadata };
        for (const [key, step] of state.steps) saved.steps.set(key, mergeStep(saved.steps.get(key), step));
      } catch (error) {
        errors.push(`${path.basename(file)}: ${error.code || error.message}`);
      }
    }
    const present = new Set(files);
    for (const file of this.states.keys()) if (!present.has(file)) this.states.delete(file);

    const summaries = readSummariesMetadata(this.root);
    const annotationTitles = readAnnotations(path.join(this.root, 'annotations'), errors);

    const sessions = [];
    let missing = 0;
    const ordered = [...this.history].sort(([a, left], [b, right]) =>
      (left.metadata.startedAt || '').localeCompare(right.metadata.startedAt || '') || a.localeCompare(b));

    for (const [id, saved] of ordered) {
      const meta = saved.metadata;
      const summary = summaries.byId.get(id);
      if (summary?.title) meta.summaryTitle = summary.title;
      if (summary?.cwd) meta.cwd = summary.cwd;
      if (summary?.parentId) meta.parentId = summary.parentId;
      const annTitle = annotationTitles.get(id);
      if (annTitle) meta.annotationTitle = annTitle;
      if (!meta.startedAt && summary?.startedAt) meta.startedAt = summary.startedAt;

      const buckets = new Map();
      let records = 0, latestAt = null;
      for (const step of [...saved.steps.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
        const day = dateKey(step.timestamp, this.timeZone);
        if (!day || !(step.usage.input_tokens + step.usage.output_tokens)) continue;
        const key = `${day}|${step.model}`;
        if (!buckets.has(key)) buckets.set(key, { day, model: step.model, ...blank(), updates: 0, latestAt: step.timestamp });
        const bucket = buckets.get(key);
        for (const field of FIELDS) bucket[field] += step.usage[field] || 0;
        bucket.updates++;
        bucket.latestAt = step.timestamp;
        latestAt = step.timestamp;
        records++;
      }
      if (!records) missing++;
      const cwd = meta.cwd || summary?.cwd || '';
      sessions.push({
        id,
        parentId: meta.parentId || null,
        startedAt: meta.startedAt || summary?.startedAt || null,
        title: meta.summaryTitle || meta.annotationTitle || `${cwd ? path.basename(cwd) : 'Antigravity 会话'} · ${id.slice(0, 12)}`,
        cwd,
        provider: 'Antigravity',
        latestAt,
        records,
        buckets: [...buckets.values()],
        usageSource: liveIds.has(id) ? 'log' : 'saved',
      });
    }

    if (this.historyLoadError) errors.push(this.historyLoadError);
    if (this.historyPath && Date.now() - this.lastHistoryWrite > 10000) {
      try {
        const content = JSON.stringify({
          version: 1,
          source: this.root,
          timeZone: this.timeZone,
          sessions: [...this.history].map(([id, saved]) => ({ id, metadata: saved.metadata, steps: [...saved.steps.values()] })),
        });
        if (content !== this.historyContent) {
          fs.mkdirSync(path.dirname(this.historyPath), { recursive: true });
          fs.writeFileSync(`${this.historyPath}.tmp`, content, 'utf8');
          fs.renameSync(`${this.historyPath}.tmp`, this.historyPath);
          this.historyContent = content;
        }
        this.lastHistoryWrite = Date.now();
      } catch (error) {
        errors.push(`Failed to save Antigravity usage snapshot: ${error.code || error.message}`);
      }
    }

    this.scannedAt = Date.now();
    this.cached = {
      sessions,
      identities: summaries.identities,
      retainedSummaries: [],
      metadataError: summaries.metadataError,
      diagnostics: {
        malformed: [...this.states.values()].reduce((n, state) => n + state.malformed, 0),
        duplicateSnapshots: 0,
        counterResets: 0,
        sessionsWithoutUsage: missing,
      },
      scannedAt: new Date().toISOString(),
      timeZone: this.timeZone,
      today: dateKey(new Date(), this.timeZone),
      source: this.root,
      sources: [brainDir],
      files: files.length,
      errors,
      snapshotPath: this.historyPath,
      tokenDetailAvailable: sessions.some(session => session.records > 0),
      savedSessionCount: sessions.filter(session => session.usageSource === 'saved').length,
    };
    return this.cached;
  }
}

module.exports = { AntigravityUsageStore, normalizeAntigravityUsage, consumeAntigravityLine, newAntigravityState, parseWorkspaceUri, parsePbtxtTitle };
