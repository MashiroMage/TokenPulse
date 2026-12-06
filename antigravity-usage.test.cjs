'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const { AntigravityUsageStore, normalizeAntigravityUsage, parseWorkspaceUri, parsePbtxtTitle } = require('./antigravity-usage.cjs');
const Pricing = require('./antigravity-pricing.js');

const secret = 'PRIVATE_ANTIGRAVITY_PROMPT_MUST_NOT_BE_SAVED';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-usage-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, brain: path.join(root, 'brain'), history: path.join(root, 'data', 'history.json') };
}

function writeTranscript(brain, convId, entries, relativePath = '.system_generated/logs/transcript.jsonl') {
  const file = path.join(brain, convId, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, entries.map(entry => typeof entry === 'string' ? entry : JSON.stringify(entry)).join('\n') + '\n');
  return file;
}

function step(stepIndex, usage, overrides = {}) {
  return {
    step_index: stepIndex,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    created_at: '2026-11-24T16:05:00Z',
    model: 'gemini-4-hydrogen-high',
    ...usage,
    thinking: secret,
    content: secret,
    ...overrides,
  };
}

const totals = data => data.sessions.flatMap(s => s.buckets).reduce((sum, b) => sum + b.input_tokens + b.output_tokens, 0);

test('normalizes Antigravity uncached input + cache_read_tokens into total input_tokens', () => {
  assert.deepEqual(normalizeAntigravityUsage({ input_tokens: 3831, cache_read_tokens: 15124, output_tokens: 470 }), {
    input_tokens: 18955,
    cached_input_tokens: 15124,
    cache_write_input_tokens: 0,
    cache_write_1h_input_tokens: 0,
    output_tokens: 470,
    reasoning_output_tokens: 0,
  });
  assert.equal(normalizeAntigravityUsage({ input_tokens: -5, cache_read_tokens: 'bad', output_tokens: Infinity }).input_tokens, 0);
});

test('scans transcript.jsonl, ignores chunks and transcript_full, deduplicates step_index, and groups by UTC+8 day', t => {
  const f = fixture(t);
  const file = writeTranscript(f.brain, 'conv-main', [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-24T15:50:00Z', content: secret },
    step(1, { input_tokens: 1000, cache_read_tokens: 0, output_tokens: 100 }, { created_at: '2026-11-24T15:59:59Z', status: 'RUNNING' }),
    step(1, { input_tokens: 1000, cache_read_tokens: 0, output_tokens: 150 }, { created_at: '2026-11-24T15:59:59Z', status: 'DONE' }),
    step(2, { input_tokens: 200, cache_read_tokens: 1000, output_tokens: 50 }, { created_at: '2026-11-24T16:00:01Z' }),
    '{"type": broken',
  ]);
  // Duplicates that Antigravity also writes under logs/ must not be double-counted.
  writeTranscript(f.brain, 'conv-main', [step(1, { input_tokens: 1000, cache_read_tokens: 0, output_tokens: 150 })], '.system_generated/logs/transcript_full.jsonl');
  writeTranscript(f.brain, 'conv-main', [step(1, { input_tokens: 1000, cache_read_tokens: 0, output_tokens: 150 })], '.system_generated/logs/chunks/transcript/00000000.jsonl');

  const store = new AntigravityUsageStore(f.root);
  const data = store.scan(true);
  assert.equal(data.files, 1);
  assert.equal(data.diagnostics.malformed, 1);
  assert.equal(totals(data), 2400);
  const session = data.sessions[0];
  assert.equal(session.records, 2);
  assert.deepEqual(session.buckets.map(b => [b.day, b.input_tokens, b.cached_input_tokens, b.output_tokens]), [
    ['2026-11-24', 1000, 0, 150],
    ['2026-11-25', 1200, 1000, 50],
  ]);

  fs.appendFileSync(file, JSON.stringify(step(3, { input_tokens: 100, cache_read_tokens: 900, output_tokens: 20 })) + '\n');
  assert.equal(totals(store.scan(true)), 3420);
  assert.equal(totals(store.scan(true)), 3420);
});

test('checkpoint steps without a model ID inherit the preceding model of the same conversation', t => {
  const f = fixture(t);
  const checkpoint = (index, usage) => ({ step_index: index, source: 'SYSTEM', type: 'CHECKPOINT', status: 'DONE',
    created_at: '2026-11-24T16:05:00Z', content: secret, ...usage });
  writeTranscript(f.brain, 'conv-orphan', [checkpoint(1, { input_tokens: 5, output_tokens: 1 })]);
  writeTranscript(f.brain, 'conv-main', [
    step(1, { input_tokens: 100, output_tokens: 10 }, { model: 'gemini-4-neon-high' }),
    checkpoint(2, { input_tokens: 50, cache_read_tokens: 500, output_tokens: 20 }),
    step(3, { input_tokens: 10, output_tokens: 1 }),
  ]);
  const data = new AntigravityUsageStore(f.root).scan(true);
  const models = id => data.sessions.find(session => session.id === id).buckets.map(b => [b.model, b.input_tokens + b.output_tokens]);
  assert.deepEqual(models('conv-main'), [['gemini-4-neon-high', 680], ['gemini-4-hydrogen-high', 11]]);
  assert.deepEqual(models('conv-orphan'), [['未知模型', 6]]);
});

test('reads a replaced Antigravity transcript and counts overlapping steps once', t => {
  const f = fixture(t);
  const shared = step(1, { input_tokens: 10, output_tokens: 1 });
  const file = writeTranscript(f.brain, 'conv-main', [shared, step(2, { input_tokens: 20, output_tokens: 2 })]);
  const store = new AntigravityUsageStore(f.root, 'Asia/Singapore', f.history);
  assert.equal(totals(store.scan(true)), 33);
  const replacement = writeTranscript(f.brain, 'conv-main', [shared, step(3, { input_tokens: 30, output_tokens: 3 })], '.system_generated/logs/replacement.tmp');
  assert.equal(fs.statSync(replacement).size, fs.statSync(file).size);
  fs.renameSync(replacement, file);
  const result = store.scan(true);
  assert.equal(totals(result), 66);
  assert.equal(result.sessions[0].records, 3);
  assert.equal(totals(store.scan(true)), 66);
});

test('reads titles, workspace_uris, subagent parents from conversation_summaries.db and annotations, and persists numeric history safely', t => {
  const f = fixture(t);
  writeTranscript(f.brain, 'conv-parent', [step(1, { input_tokens: 500, cache_read_tokens: 0, output_tokens: 50 })]);
  writeTranscript(f.brain, 'conv-child', [step(1, { input_tokens: 200, cache_read_tokens: 100, output_tokens: 25 })]);
  writeTranscript(f.brain, 'conv-annotated', [step(1, { input_tokens: 300, cache_read_tokens: 0, output_tokens: 30 })]);

  fs.mkdirSync(path.join(f.root, 'annotations'), { recursive: true });
  fs.writeFileSync(path.join(f.root, 'annotations', 'conv-annotated.pbtxt'), 'title:"Annotated \\"Task\\"" last_user_view_time:{seconds:1795569210}');

  const db = new DatabaseSync(path.join(f.root, 'conversation_summaries.db'));
  try {
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, workspace_uris TEXT,
        parent_conversation_id TEXT, agent_name TEXT, last_user_input_time TEXT, last_modified_time TEXT
      );
      CREATE TABLE conversation_parents (conversation_id TEXT PRIMARY KEY, parent_id TEXT NOT NULL);
    `);
    const insert = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    insert.run('conv-parent', '主任务标题', secret, '["file:///c%3A/Example/Workspace"]', '', '', '2026-11-24T16:00:00Z', '2026-11-24T16:05:00Z');
    insert.run('conv-child', '子代理任务', secret, '["file:///c%3A/Example/Workspace"]', 'conv-parent', 'research', '2026-11-24T16:01:00Z', '2026-11-24T16:05:00Z');
  } finally {
    db.close();
  }

  const first = new AntigravityUsageStore(f.root, 'Asia/Singapore', f.history).scan(true);
  const parent = first.sessions.find(s => s.id === 'conv-parent');
  const child = first.sessions.find(s => s.id === 'conv-child');
  const annotated = first.sessions.find(s => s.id === 'conv-annotated');
  assert.equal(parent.title, '主任务标题');
  assert.equal(path.basename(parent.cwd), 'Workspace');
  assert.equal(child.parentId, 'conv-parent');
  assert.equal(annotated.title, 'Annotated "Task"');
  assert.ok(!fs.readFileSync(f.history, 'utf8').includes(secret));

  fs.rmSync(f.brain, { recursive: true, force: true });
  const restored = new AntigravityUsageStore(f.root, 'Asia/Singapore', f.history).scan(true);
  assert.equal(totals(restored), 1205);
  assert.equal(restored.savedSessionCount, 3);
  assert.equal(restored.sessions.every(s => s.usageSource === 'saved'), true);
});

test('absent Antigravity directory returns a usable empty result', t => {
  const f = fixture(t);
  const data = new AntigravityUsageStore(path.join(f.root, 'missing')).scan(true);
  assert.deepEqual(data.sessions, []);
  assert.deepEqual(data.errors, []);
  assert.equal(data.files, 0);
  assert.equal(data.tokenDetailAvailable, false);
  assert.equal(parseWorkspaceUri('["file:///c%3A/Example/Workspace"]'), process.platform === 'win32' ? 'c:\\Example\\Workspace' : '/c:/Example/Workspace');
  assert.equal(parsePbtxtTitle('title:"Hello" last_user_view_time:{seconds:1}'), 'Hello');
});

test('Antigravity pricing strips effort and thinking suffixes without guessing unknown models', () => {
  const stats = { input_tokens: 1e6, cached_input_tokens: 2e5, output_tokens: 1e5 };
  const hydrogen = Pricing.estimate('gemini-4-hydrogen-high', stats);
  assert.equal(hydrogen.input, 1.2);
  assert.equal(hydrogen.cached, 0.015);
  assert.equal(hydrogen.output, 0.75);
  assert.ok(Math.abs(hydrogen.total - 1.965) < 1e-10);
  const carbon = Pricing.estimate('gemini-4-carbon', stats);
  assert.deepEqual(carbon.rate, { input: 4, cached: 0.2, output: 20 });
  for (const model of ['agentrouter/gemini-4-carbon:high', 'google/models/gemini-4-carbon-low', 'cube/models/gemini-4-carbon-tiered:high']) {
    assert.deepEqual(Pricing.estimate(model, stats), carbon);
  }
  assert.deepEqual(Pricing.estimate('gemini-4-argon-high', stats), Pricing.estimate('gemini-4-argon', stats));
  const neon = Pricing.estimate('gemini-4-neon-high', stats);
  assert.ok(Math.abs(neon.total - 3.93) < 1e-10);
  assert.deepEqual(Pricing.estimate('gemini-4-neon-xhigh', stats), neon);
  assert.deepEqual(Pricing.estimate('gemini-4-hydrogen-tiered-high', stats), hydrogen);
  assert.ok(Pricing.estimate('claude-sonnet-4-6-thinking', stats));
  assert.deepEqual(Pricing.estimate('cube/claude-sonnet-4-6:thinking', stats), Pricing.estimate('claude-sonnet-4-6', stats));
  for (const model of ['claude-opus-5-5-high', 'claude-opus-5-5:xhigh', 'claude-opus-5-5-thinking-high']) {
    assert.deepEqual(Pricing.estimate(model, stats), Pricing.estimate('claude-opus-5-5', stats));
  }
  assert.equal(Pricing.normalizeModel('claude-sonnet-4-6-20260101-thinking'), 'claude-sonnet-4-6-20260101');
  for (const model of ['gemini-4-unknown-high', 'agentrouter/gemini-4-carbon:unknown', 'relay/custom/gemini-4-carbon', 'claude-opus-5-5-turbo']) {
    assert.equal(Pricing.estimate(model, stats), null);
  }
});

test('Antigravity page recovers from empty state and filters mixed-provider usage, costs and exports', async t => {
  const f = fixture(t);
  const elements = new Map();
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', innerHTML: '', style: {}, hidden: id === 'desktopUsage', listeners: {},
      classList: { add() {}, toggle() {} }, addEventListener(type, listener) { this.listeners[type] = listener; }, removeAttribute() {}, setAttribute() {},
    });
    return elements.get(id);
  }
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) element(id);
  for (const [id, value] of [['sort', 'tokens'], ['trendMode', 'day'], ['historyMode', 'day']]) element(id).value = value;

  const emptyData = new AntigravityUsageStore(f.root).scan(true);
  const context = vm.createContext({
    document: { getElementById: element, querySelectorAll: () => [], body: element('body'), addEventListener() {} },
    location: { pathname: '/antigravity' },
    window: { UsagePeriods: require('./periods.js'), UsagePricing: require('./pricing.js'), AntigravityPricing: Pricing },
    setInterval() {}, setTimeout() {},
    fetch: async () => ({ ok: true, json: async () => emptyData }),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8') + `
    globalThis.updateFixture = value => { data = value; render(); };
    download = rows => { globalThis.exportedRows = rows; };
  `, context);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(element('tokenEmpty').hidden, false);
  assert.equal(element('tokenSections').hidden, true);
  assert.equal(element('export').disabled, true);
  assert.equal(element('pricingSource').textContent, 'Gemini Official Rates');

  const usage = { input_tokens: 800000, cache_read_tokens: 200000, output_tokens: 100000 };
  const timestamp = new Date().toISOString();
  writeTranscript(f.brain, 'conv-live', [
    step(1, usage, { created_at: timestamp }),
    step(2, usage, { created_at: timestamp, model: 'agentrouter/gemini-4-carbon:high' }),
  ]);
  const populated = new AntigravityUsageStore(f.root).scan(true);
  context.updateFixture(populated);
  assert.equal(element('tokenSections').hidden, false);
  assert.equal(element('tokenEmpty').hidden, true);
  assert.equal(element('export').disabled, false);
  assert.equal(element('total').textContent, '2,200,000');
  assert.equal(element('pricingCoverage').textContent, 'All priced');
  assert.match(element('supplier').innerHTML, /value="Antigravity"/);
  assert.match(element('supplier').innerHTML, /value="agentrouter"/);

  for (const [supplier, model, cost, amount] of [
    ['agentrouter', 'agentrouter/gemini-4-carbon:high', 5.24, '$5.24'],
    ['Antigravity', 'gemini-4-hydrogen-high', 1.965, '$1.96'],
  ]) {
    element('supplier').value = supplier;
    element('supplier').listeners.change();
    assert.equal(element('total').textContent, '1,100,000');
    assert.equal(element('heroCost').textContent, amount);
    assert.ok(element('models').innerHTML.includes(model));
    context.exportCsv();
    assert.equal(context.exportedRows.length, 2);
    assert.equal(context.exportedRows[1][4], model);
    assert.equal(context.exportedRows[1][7], 1100000);
    assert.equal(context.exportedRows[1][16], cost);
    assert.equal(context.exportedRows[1].at(-1), supplier);
    element('exportSummary').listeners.click();
    assert.equal(context.exportedRows[1][3], 1100000);
    assert.equal(context.exportedRows[1].at(-1), supplier);
  }
});
