'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Pricing = require('./pricing.js');
const { UsageStore } = require('./usage-core.cjs');

test('supplier prefixes use the exact base model rates, including cached input and output', () => {
  const stats = { input_tokens: 1e6, cached_input_tokens: 2e5, output_tokens: 1e5 };
  for (const [qualified, base] of [['cube/gpt-6.1-sol', 'gpt-6.1-sol'], ['codex/gpt-6-luna', 'gpt-6-luna']]) {
    assert.deepEqual(Pricing.estimate(qualified, stats), Pricing.estimate(base, stats));
  }
  const sol = Pricing.estimate('cube/gpt-6.1-sol', stats);
  assert.equal(sol.input, 1.6);
  assert.equal(sol.cached, 0.02);
  assert.equal(sol.output, 1);
  assert.equal(sol.total, 2.62);
  const mixed = Pricing.estimateModels(new Map([
    ['cube/gpt-6.1-sol', stats], ['codex/gpt-6-luna', stats], ['cube/custom-model', stats],
  ]));
  assert.equal(mixed.pricedTokens, 2.2e6);
  assert.equal(mixed.unpricedTokens, 1.1e6);
  assert.ok(Math.abs(mixed.total - 2.752) < 1e-10);
  for (const model of ['cube/custom-model', 'cube/other/gpt-6.1-sol', 'cube/', 'relay-gpt-6.1-sol', '__proto__']) {
    assert.equal(Pricing.estimate(model, stats), null);
  }
});

test('prefix overrides transport provider, with a fallback for unprefixed and missing model IDs', () => {
  assert.deepEqual(Pricing.splitModel('cube/gpt-6.1-sol', 'transport'), { provider: 'cube', model: 'gpt-6.1-sol' });
  assert.deepEqual(Pricing.splitModel('codex/gpt-6-luna'), { provider: 'openai', model: 'gpt-6-luna' });
  assert.deepEqual(Pricing.splitModel('gpt-6.1-sol', 'openai'), { provider: 'openai', model: 'gpt-6.1-sol' });
  assert.deepEqual(Pricing.splitModel('gpt-6.1-sol'), { provider: '未标注', model: 'gpt-6.1-sol' });
  assert.deepEqual(Pricing.splitModel(undefined), { provider: '未标注', model: '' });
});

test('Gemini 4 pricing accepts Google resource names and supplier prefixes without guessing unknown rates', () => {
  const stats = { input_tokens: 1e6, cached_input_tokens: 2e5, output_tokens: 1e5 };
  for (const [model, expected] of [['gemini-4-carbon', 5.24], ['gemini-4-argon', 5.24], ['gemini-4-neon', 3.93], ['gemini-4-hydrogen', 1.965]]) {
    for (const prefix of ['', 'models/', 'google/', 'google/models/', 'vertex/', 'google-vertex/models/', 'cube/', 'auto/']) {
      const cost = Pricing.estimate(prefix + model, stats);
      assert.ok(Math.abs(cost.total - expected) < 1e-10, prefix + model);
      assert.deepEqual(cost.rate, Pricing.rates[model]);
    }
  }
  const hydrogen = Pricing.estimate('google/models/gemini-4-hydrogen', stats);
  assert.equal(hydrogen.input, 1.2);
  assert.equal(hydrogen.cached, 0.015);
  assert.equal(hydrogen.output, 0.75);
  for (const model of ['google/models/custom-model', 'google/models/other/gemini-4-hydrogen', 'gemini-4-unknown', 'google/models/__proto__']) {
    assert.equal(Pricing.estimate(model, stats), null);
  }
});

test('historical supplier aliases merge for explicit prefixes and unprefixed fallback providers', () => {
  for (const [alias, canonical] of [['grimoire', 'cube'], ['codex', 'openai'], ['vertex', 'google'], ['google-vertex', 'google']]) {
    assert.equal(Pricing.splitModel(`${alias}/gpt-6-luna`, 'transport').provider, canonical);
    assert.equal(Pricing.splitModel('gpt-6-luna', ` ${alias.toUpperCase()} `).provider, canonical);
  }
  assert.deepEqual(Pricing.splitModel('google/models/gemini-4-hydrogen', 'openai'), { provider: 'google', model: 'gemini-4-hydrogen' });
  assert.deepEqual(Pricing.splitModel('models/gemini-4-hydrogen', 'vertex'), { provider: 'google', model: 'gemini-4-hydrogen' });
  assert.equal(Pricing.splitModel('agentrouter/gemini-4-hydrogen').provider, 'agentrouter');
  assert.equal(Pricing.normalizeProvider('__proto__'), '__proto__');
});

test('Codex scan preserves supplier changes and cumulative deltas across reloads and saved history', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-supplier-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'sessions');
  fs.mkdirSync(folder);
  const entries = [
    { type: 'session_meta', timestamp: '2026-11-12T00:00:00Z', payload: { id: 'mixed', model_provider: 'transport' } },
    { type: 'turn_context', payload: { model: 'cube/gpt-6.1-sol' } },
    { type: 'event_msg', timestamp: '2026-11-12T00:01:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 100, output_tokens: 10 } } } },
    { type: 'turn_context', payload: { model: 'codex/gpt-6-luna' } },
    { type: 'event_msg', timestamp: '2026-11-12T00:02:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 150, output_tokens: 15 } } } },
  ];
  const file = path.join(folder, 'mixed.jsonl'), history = path.join(root, 'history.json');
  fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  const store = new UsageStore(root, 'Asia/Singapore', history);
  const first = store.scan(true).sessions[0];
  assert.equal(first.provider, 'transport');
  assert.deepEqual(first.buckets.map(bucket => [bucket.model, bucket.input_tokens, bucket.output_tokens]), [
    ['cube/gpt-6.1-sol', 100, 10], ['codex/gpt-6-luna', 50, 5],
  ]);
  assert.deepEqual(store.scan(true).sessions[0].buckets, first.buckets);
  fs.unlinkSync(file);
  const restored = new UsageStore(root, 'Asia/Singapore', history).scan(true).sessions[0];
  assert.equal(restored.usageSource, 'saved');
  assert.deepEqual(restored.buckets, first.buckets);
});

function counterFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-counter-revision-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'sessions'));
  const history = path.join(root, 'history.json');
  return { root, history, write(name, entries) {
    const file = path.join(root, 'sessions', name + '.jsonl');
    fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
    return file;
  } };
}
const counterMeta = timestamp => ({ type: 'session_meta', timestamp, payload: { id: 'counter-test', model_provider: 'cube' } });
const counterModel = model => ({ type: 'turn_context', payload: { model } });
const usageCounts = (input, cached, output, reasoning = 0) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: reasoning });
const counterEvent = (timestamp, total, last) => ({ type: 'event_msg', timestamp, payload: { type: 'token_count', info: { total_token_usage: total, ...(last ? { last_token_usage: last } : {}) } } });

test('last-only Codex usage stays on its original day and model without doubling the next cumulative report', t => {
  const f = counterFixture(t);
  const firstModel = 'cube/gpt-6.2-sol', nextModel = 'cube/gpt-6.2-astra';
  const file = f.write('partial', [counterMeta('2026-11-23T15:00:00Z'), counterModel(firstModel),
    counterEvent('2026-11-23T15:58:00Z', usageCounts(100, 60, 10)),
    counterEvent('2026-11-23T15:59:00Z', null, usageCounts(50, 30, 5)),
  ]);
  const store = new UsageStore(f.root);
  const buckets = () => store.scan(true).sessions[0].buckets.map(b => [b.day, b.model, b.input_tokens, b.cached_input_tokens, b.output_tokens]);
  assert.deepEqual(buckets(), [['2026-11-23', firstModel, 150, 90, 15]]);
  const append = (...rows) => fs.appendFileSync(file, rows.map(row => JSON.stringify(row) + '\n').join(''));
  append(counterModel(nextModel), counterEvent('2026-11-23T16:01:00Z', usageCounts(175, 103, 18), usageCounts(25, 13, 3)));
  assert.deepEqual(buckets(), [['2026-11-23', firstModel, 150, 90, 15], ['2026-11-24', nextModel, 25, 13, 3]]);
  append(counterEvent('2026-11-23T16:02:00Z', null, usageCounts(25, 10, 4)),
    counterEvent('2026-11-23T16:03:00Z', usageCounts(195, 111, 20), usageCounts(20, 8, 2)));
  assert.deepEqual(buckets(), [['2026-11-23', firstModel, 150, 90, 15], ['2026-11-24', nextModel, 45, 21, 5]]);
});

test('Codex preserves dates and cumulative baselines when an older rollout disappears, including after restart', t => {
  const f = counterFixture(t);
  const firstModel = 'cube/gpt-6.2-sol', nextModel = 'cube/gpt-6.2-astra';
  const firstEntries = [counterMeta('2026-11-23T01:00:00Z'), counterModel(firstModel),
    counterEvent('2026-11-23T01:01:00Z', usageCounts(100, 60, 10))];
  const oldFile = f.write('old-segment', firstEntries);
  const newFile = f.write('new-segment', [counterMeta('2026-11-24T01:00:00Z'), counterModel(nextModel),
    counterEvent('2026-11-24T01:01:00Z', usageCounts(140, 90, 14), usageCounts(40, 30, 4)),
  ]);
  const openStore = () => new UsageStore(f.root, 'Asia/Singapore', f.history);
  const store = openStore();
  const buckets = data => data.sessions[0].buckets.map(b => [b.day, b.model, b.input_tokens, b.cached_input_tokens, b.output_tokens]);
  const expected = [['2026-11-23', firstModel, 100, 60, 10], ['2026-11-24', nextModel, 40, 30, 4]];
  assert.deepEqual(buckets(store.scan(true)), expected);
  fs.unlinkSync(oldFile);
  assert.deepEqual(buckets(store.scan(true)), expected);
  const reopened = openStore();
  assert.deepEqual(buckets(reopened.scan(true)), expected);
  f.write('restored-segment', firstEntries);
  fs.appendFileSync(newFile, JSON.stringify(counterEvent('2026-11-24T01:02:00Z', usageCounts(150, 96, 15), usageCounts(10, 6, 1))) + '\n');
  const updated = [['2026-11-23', firstModel, 100, 60, 10], ['2026-11-24', nextModel, 50, 36, 5]];
  assert.deepEqual(buckets(reopened.scan(true)), updated);
  assert.deepEqual(buckets(openStore().scan(true)), updated);
});

test('a genuine Codex counter reset does not absorb last-only usage from the prior segment', t => {
  const f = counterFixture(t);
  f.write('reset-after-estimate', [counterMeta('2026-11-24T01:00:00Z'), counterModel('cube/gpt-6.2-sol'),
    counterEvent('2026-11-24T01:01:00Z', usageCounts(100, 60, 10)),
    counterEvent('2026-11-24T01:02:00Z', null, usageCounts(50, 30, 5)),
    counterEvent('2026-11-24T01:03:00Z', usageCounts(25, 12, 2), usageCounts(25, 12, 2)),
    counterEvent('2026-11-24T01:04:00Z', usageCounts(60, 30, 6), usageCounts(35, 18, 4)),
  ]);
  const report = new UsageStore(f.root).scan(true);
  const [bucket] = report.sessions[0].buckets;
  assert.deepEqual([bucket.input_tokens, bucket.cached_input_tokens, bucket.output_tokens], [210, 120, 21]);
  assert.equal(report.diagnostics.counterResets, 1);
});

test('Codex v2 subagents keep their own counters and omit inherited rollout history', t => {
  const f = counterFixture(t);
  const day = '2026-11-24';
  const parentModel = 'cube/gpt-6.2-sol', childModel = 'cube/gpt-6.2-astra';
  const time = minute => `${day}T01:${minute}:00Z`;
  const meta = (id, minute, extra = {}) => ({ type: 'session_meta', timestamp: time(minute), payload: { id, model_provider: 'cube', ...extra } });
  const entry = (ordinal, value) => ({ ...value, ordinal });
  const inherited = counterEvent(time('01'), usageCounts(1000, 800, 100), usageCounts(1000, 800, 100));
  f.write('parent', [entry(0, meta('parent', '00')), counterModel(parentModel), entry(10, inherited),
    counterEvent(time('04'), usageCounts(1500, 1200, 150), usageCounts(500, 400, 50)),
  ]);
  f.write('first-worker', [entry(0, meta('first-worker', '02', { parent_thread_id: 'parent', agent_nickname: 'worker', subagent_history_start_ordinal: 5 })),
    entry(1, meta('parent', '00')), entry(2, counterModel(parentModel)), entry(3, inherited),
    entry(5, counterModel(childModel)), entry(6, counterEvent(time('03'), usageCounts(75, 60, 8))),
    entry(7, counterEvent(time('06'), usageCounts(150, 110, 15), usageCounts(75, 50, 7))),
  ]);
  f.write('second-worker', [entry(0, meta('second-worker', '02', { source: { subagent: { thread_spawn: { parent_thread_id: 'parent' } } }, subagent_history_start_ordinal: 3 })),
    entry(1, meta('parent', '00')), entry(3, counterModel(childModel)),
    entry(4, counterEvent(time('05'), usageCounts(60, 40, 6))),
  ]);
  const savedOnly = session('saved-only', 'cube', [bucket(day, parentModel)]);
  fs.writeFileSync(f.history, JSON.stringify({ version: 1, source: f.root, timeZone: 'Asia/Singapore',
    sessions: [session('parent', 'cube', [bucket(day, parentModel)]), savedOnly] }));

  const store = new UsageStore(f.root, 'Asia/Singapore', f.history);
  const result = store.scan(true);
  const rows = data => data.sessions.map(row => [row.id, row.parentId, row.usageSource,
    row.buckets.map(b => [b.model, b.input_tokens, b.cached_input_tokens, b.output_tokens])]);
  const expected = [
    ['parent', null, 'log', [[parentModel, 1500, 1200, 150]]],
    ['first-worker', 'parent', 'log', [[childModel, 150, 110, 15]]],
    ['second-worker', 'parent', 'log', [[childModel, 60, 40, 6]]],
    ['saved-only', null, 'saved', [[parentModel, 1000000, 200000, 100000]]],
  ];
  assert.deepEqual(rows(result), expected);
  assert.equal(result.sessions[1].title, 'worker');
  assert.equal(result.diagnostics.counterResets, 0);
  assert.equal(result.diagnostics.duplicateSnapshots, 0);
  assert.deepEqual(rows(store.scan(true)), expected);
  assert.deepEqual(rows(new UsageStore(f.root, 'Asia/Singapore', f.history).scan(true)), expected);
  const persisted = JSON.parse(fs.readFileSync(f.history, 'utf8'));
  assert.equal(persisted.version, 2);
  assert.deepEqual(persisted.sessions.find(row => row.id === 'saved-only').buckets, savedOnly.buckets);
  assert.equal(persisted.sessions.find(row => row.id === 'first-worker').snapshots.length, 2);
  assert.ok(!Object.hasOwn(result.sessions[1], 'snapshots'));
  for (const name of ['parent', 'first-worker', 'second-worker']) fs.unlinkSync(path.join(f.root, 'sessions', name + '.jsonl'));
  assert.deepEqual(rows(new UsageStore(f.root, 'Asia/Singapore', f.history).scan(true)).sort(),
    expected.map(([id, parentId, , buckets]) => [id, parentId, 'saved', buckets]).sort());
});

test('resumed-log revision subtracts the corrected output without replaying lifetime counters', t => {
  const f = counterFixture(t);
  const model = 'cube/gpt-6.2-sol';
  f.write('before-resume', [counterMeta('2026-11-23T09:00:00Z'), counterModel(model),
    counterEvent('2026-11-23T09:15:00Z', usageCounts(200000000, 180000000, 800000, 200000)),
    counterEvent('2026-11-24T06:25:00Z', usageCounts(201000000, 180900000, 805000, 200200), usageCounts(100000, 90000, 400)),
  ]);
  f.write('after-resume', [counterMeta('2026-11-24T06:26:00Z'), counterModel(model),
    counterEvent('2026-11-24T06:27:00Z', usageCounts(201000070, 180900000, 804860, 200200), usageCounts(100070, 90000, 260)),
    counterEvent('2026-11-24T06:50:00Z', usageCounts(205000000, 184500000, 815000, 202000)),
  ]);
  const store = new UsageStore(f.root, 'Asia/Singapore', f.history);
  const first = store.scan(true);
  assert.equal(first.diagnostics.counterResets, 0);
  assert.equal(first.diagnostics.counterCorrections, 1);
  const today = first.sessions[0].buckets.find(b => b.day === '2026-11-24');
  assert.equal(today.input_tokens, 5000000);
  assert.equal(today.cached_input_tokens, 4500000);
  assert.equal(today.output_tokens, 15000);
  assert.equal(today.reasoning_output_tokens, 2000);
  assert.equal(today.input_tokens + today.output_tokens, 5015000);
  assert.ok(Math.abs(Pricing.estimate(model, today).total - 1.6) < 1e-10);
  assert.deepEqual(store.scan(true).sessions[0].buckets, first.sessions[0].buckets);
  assert.deepEqual(new UsageStore(f.root, 'Asia/Singapore', f.history).scan(true).sessions[0].buckets, first.sessions[0].buckets);
  fs.unlinkSync(path.join(f.root, 'sessions', 'before-resume.jsonl'));
  fs.unlinkSync(path.join(f.root, 'sessions', 'after-resume.jsonl'));
  const saved = new UsageStore(f.root, 'Asia/Singapore', f.history).scan(true).sessions[0];
  assert.equal(saved.usageSource, 'saved');
  assert.deepEqual(saved.buckets, first.sessions[0].buckets);
});

test('a missing Codex installation returns empty data without a metadata error', t => {
  const fixture = counterFixture(t);
  const result = new UsageStore(path.join(fixture.root, 'not-installed')).scan(true);
  assert.deepEqual(result.sessions, []);
  assert.deepEqual(result.errors, []);
  assert.equal(result.metadataError, null);
  assert.equal(result.files, 0);
});

test('a Codex usage event without a valid timestamp does not change the next event delta', t => {
  const fixture = counterFixture(t);
  fixture.write('bad-timestamp', [counterMeta('2026-11-24T01:00:00Z'), counterModel('gpt-6.2-sol'),
    counterEvent('2026-11-24T01:01:00Z', usageCounts(100, 50, 10)),
    counterEvent(null, usageCounts(9999, 9000, 99)),
    counterEvent('2026-11-24T01:02:00Z', usageCounts(150, 75, 12)),
  ]);
  const result = new UsageStore(fixture.root).scan(true);
  assert.equal(result.diagnostics.malformed, 1);
  assert.equal(result.diagnostics.counterResets, 0);
  const [bucket] = result.sessions[0].buckets;
  assert.deepEqual([bucket.input_tokens, bucket.cached_input_tokens, bucket.output_tokens, bucket.updates], [150, 75, 12, 2]);
});

test('a revision after midnight or a model switch adjusts the original bucket, including a purely negative correction', t => {
  const f = counterFixture(t);
  const originalModel = 'cube/gpt-6.2-sol', nextModel = 'cube/gpt-6.2-astra';
  f.write('revision', [counterMeta('2026-11-23T15:00:00Z'), counterModel(originalModel),
    counterEvent('2026-11-23T15:59:00Z', usageCounts(1000, 800, 100, 20), usageCounts(100, 80, 10, 2)),
    counterModel(nextModel),
    counterEvent('2026-11-23T16:01:00Z', usageCounts(1000, 790, 98, 19), usageCounts(100, 70, 8, 1)),
    counterEvent('2026-11-23T16:02:00Z', usageCounts(1050, 820, 103, 20), usageCounts(50, 30, 5, 1)),
  ]);
  const result = new UsageStore(f.root).scan(true);
  assert.equal(result.diagnostics.counterResets, 0);
  assert.equal(result.diagnostics.counterCorrections, 1);
  assert.deepEqual(result.sessions[0].buckets.map(b => [b.day, b.model, b.input_tokens, b.cached_input_tokens, b.output_tokens, b.reasoning_output_tokens]), [
    ['2026-11-23', originalModel, 1000, 790, 98, 19],
    ['2026-11-24', nextModel, 50, 30, 5, 1],
  ]);
});

test('revising both input and output preserves corrections instead of inventing a new counter segment', t => {
  const f = counterFixture(t);
  f.write('both-revised', [counterMeta('2026-11-24T01:00:00Z'), counterModel('cube/gpt-6.2-sol'),
    counterEvent('2026-11-24T01:01:00Z', usageCounts(1000, 800, 100), usageCounts(100, 80, 10)),
    counterEvent('2026-11-24T01:02:00Z', usageCounts(990, 790, 98), usageCounts(90, 70, 8)),
    counterEvent('2026-11-24T01:03:00Z', usageCounts(1040, 820, 103), usageCounts(50, 30, 5)),
  ]);
  const result = new UsageStore(f.root).scan(true);
  assert.equal(result.diagnostics.counterResets, 0);
  assert.equal(result.diagnostics.counterCorrections, 1);
  assert.equal(result.sessions[0].buckets[0].input_tokens, 1040);
  assert.equal(result.sessions[0].buckets[0].output_tokens, 103);
});

test('genuine counter resets remain segmented, with or without last-usage reports', t => {
  for (const withLast of [false, true]) {
    const f = counterFixture(t);
    f.write('real-reset', [counterMeta('2026-11-24T01:00:00Z'), counterModel('cube/gpt-6.2-sol'),
      counterEvent('2026-11-24T01:01:00Z', usageCounts(1000, 800, 100), withLast ? usageCounts(1000, 800, 100) : null),
      counterEvent('2026-11-24T01:02:00Z', usageCounts(50, 30, 5), withLast ? usageCounts(50, 30, 5) : null),
      counterEvent('2026-11-24T01:03:00Z', usageCounts(80, 50, 8), withLast ? usageCounts(30, 20, 3) : null),
    ]);
    const result = new UsageStore(f.root).scan(true);
    assert.equal(result.diagnostics.counterResets, 1);
    assert.equal(result.diagnostics.counterCorrections, 0);
    assert.equal(result.sessions[0].buckets[0].input_tokens, 1080);
    assert.equal(result.sessions[0].buckets[0].cached_input_tokens, 850);
    assert.equal(result.sessions[0].buckets[0].output_tokens, 108);
  }
});

function continuationMeta(timestamp, base) {
  const meta = counterMeta(timestamp);
  meta.ordinal = base;
  meta.payload.history_base = { thread_id: 'counter-test', end_ordinal_exclusive: base };
  return meta;
}
const numberedEvent = (ordinal, ...args) => ({ ...counterEvent(...args), ordinal });

test('interleaved Codex continuations keep requests on both sides of the rollback across reloads', t => {
  const fixture = counterFixture(t);
  const initial = 'cube/gpt-6.2-sol', resumed = 'codex/gpt-6.3-astra';
  const primary = fixture.write('primary', [
    counterMeta('2026-11-24T15:00:00Z'), counterModel(initial),
    numberedEvent(10, '2026-11-24T15:01:00Z', usageCounts(1000, 800, 100), usageCounts(100, 80, 10)),
    numberedEvent(20, '2026-11-24T15:02:00Z', usageCounts(1100, 860, 110), usageCounts(100, 60, 10)),
    numberedEvent(30, '2026-11-24T15:03:00Z', usageCounts(1200, 920, 120), usageCounts(100, 60, 10)),
    numberedEvent(40, '2026-11-24T16:02:00Z', usageCounts(1230, 940, 123), usageCounts(30, 20, 3)),
  ]);
  const continuation = fixture.write('continuation', [
    continuationMeta('2026-11-24T16:00:00Z', 20), counterModel(resumed),
    numberedEvent(25, '2026-11-24T16:01:00Z', usageCounts(1050, 840, 105), usageCounts(50, 40, 5)),
    numberedEvent(30, '2026-11-24T16:03:00Z', usageCounts(1110, 890, 111), usageCounts(60, 50, 6)),
  ]);
  const sibling = fixture.write('sibling', [
    continuationMeta('2026-11-24T16:04:00Z', 20), counterModel(resumed),
    numberedEvent(25, '2026-11-24T16:05:00Z', usageCounts(1010, 807, 101)),
  ]);
  const open = () => new UsageStore(fixture.root, 'Asia/Singapore', fixture.history);
  const store = open();
  const check = report => {
    assert.equal(report.diagnostics.counterResets, 0);
    assert.equal(report.diagnostics.counterCorrections, 0);
    assert.deepEqual(report.sessions[0].buckets.map(row => [row.day, row.model, row.input_tokens, row.cached_input_tokens, row.output_tokens]), [
      ['2026-11-24', initial, 1200, 920, 120],
      ['2026-11-25', resumed, 120, 97, 12],
      ['2026-11-25', initial, 30, 20, 3],
    ]);
  };
  check(store.scan(true));
  check(store.scan(true));
  for (const file of [primary, continuation, sibling]) fs.unlinkSync(file);
  check(open().scan(true));
});

test('Codex continuation with one abandoned request is distinct from a correction after midnight', t => {
  const fixture = counterFixture(t);
  fixture.write('primary', [
    counterMeta('2026-11-24T15:00:00Z'), counterModel('cube/gpt-6.2-sol'),
    numberedEvent(10, '2026-11-24T15:01:00Z', usageCounts(1000, 800, 100)),
    numberedEvent(20, '2026-11-24T15:02:00Z', usageCounts(1100, 860, 110), usageCounts(100, 60, 10)),
  ]);
  fixture.write('continuation', [
    continuationMeta('2026-11-24T16:00:00Z', 15), counterModel('codex/gpt-6.3-astra'),
    numberedEvent(23, '2026-11-24T16:01:00Z', usageCounts(1050, 840, 105), usageCounts(50, 40, 5)),
  ]);
  const result = new UsageStore(fixture.root).scan(true);
  assert.equal(result.diagnostics.counterCorrections, 0);
  assert.deepEqual(result.sessions[0].buckets.map(row => [row.day, row.input_tokens, row.output_tokens]), [
    ['2026-11-24', 1100, 110], ['2026-11-25', 50, 5],
  ]);
});

test('Codex continuation with a missing base counts only verifiable requests', t => {
  const fixture = counterFixture(t);
  const model = 'codex/gpt-6.3-astra';
  fixture.write('other', [
    counterMeta('2026-11-23T01:00:00Z'), counterModel(model),
    numberedEvent(2, '2026-11-23T01:01:00Z', usageCounts(900, 750, 90)),
  ]);
  fixture.write('continuation', [
    continuationMeta('2026-11-24T01:02:00Z', 2), counterModel(model),
    numberedEvent(3, '2026-11-24T01:02:30Z', null, usageCounts(100, 80, 10)),
    numberedEvent(4, '2026-11-24T01:03:00Z', usageCounts(1200, 950, 120), usageCounts(200, 150, 20)),
    numberedEvent(5, '2026-11-24T01:04:00Z', usageCounts(1250, 980, 125), usageCounts(50, 30, 5)),
  ]);
  const result = new UsageStore(fixture.root).scan(true);
  const bucket = result.sessions[0].buckets.find(row => row.day === '2026-11-24');
  assert.deepEqual([bucket.input_tokens, bucket.cached_input_tokens, bucket.output_tokens], [350, 260, 35]);
  assert.equal(result.diagnostics.counterResets, 0);
});

test('a lone Codex continuation preserves the cumulative history when the original file was already gone', t => {
  const fixture = counterFixture(t);
  fixture.write('only', [
    continuationMeta('2026-11-24T01:02:00Z', 20), counterModel('cube/gpt-6.2-sol'),
    numberedEvent(24, '2026-11-24T01:03:00Z', usageCounts(1200, 950, 120), usageCounts(200, 150, 20)),
    numberedEvent(25, '2026-11-24T01:04:00Z', usageCounts(1250, 980, 125), usageCounts(50, 30, 5)),
  ]);
  const [bucket] = new UsageStore(fixture.root).scan(true).sessions[0].buckets;
  assert.deepEqual([bucket.input_tokens, bucket.cached_input_tokens, bucket.output_tokens], [1250, 980, 125]);
});

test('Codex counts a compaction request once on its own day and model when counters stand still', t => {
  const fixture = counterFixture(t);
  const action = 'cube/gpt-6.2-sol', compact = 'codex/gpt-6.3-astra';
  const record = (ordinal, timestamp, model, usage) => ({ type: 'token_usage_record', ordinal, timestamp, payload: { model, usage } });
  const start = usageCounts(100, 60, 10), extra = usageCounts(50, 30, 5, 2), after = usageCounts(150, 90, 15, 2);
  const file = fixture.write('compaction', [
    counterMeta('2026-11-24T15:00:00Z'), counterModel(action),
    record(1, '2026-11-24T15:01:00Z', action, start),
    numberedEvent(2, '2026-11-24T15:01:01Z', start, start),
    record(3, '2026-11-24T15:59:59Z', compact, extra),
    { type: 'compacted', ordinal: 4 },
    numberedEvent(5, '2026-11-24T16:00:00Z', start, usageCounts(0, 0, 0)),
    numberedEvent(6, '2026-11-24T16:00:01Z', start, usageCounts(0, 0, 0)),
    record(7, '2026-11-24T16:01:00Z', action, extra),
    { type: 'compacted', ordinal: 8 },
    numberedEvent(9, '2026-11-24T16:01:01Z', after, extra),
    { type: 'compacted', ordinal: 10 },
    numberedEvent(11, '2026-11-24T16:02:00Z', after, usageCounts(0, 0, 0)),
  ]);
  const scan = () => new UsageStore(fixture.root, 'Asia/Singapore', fixture.history).scan(true).sessions[0].buckets;
  const buckets = scan();
  assert.deepEqual(buckets.map(row => [row.day, row.model, row.input_tokens, row.cached_input_tokens, row.output_tokens, row.reasoning_output_tokens]), [
    ['2026-11-24', action, 100, 60, 10, 0],
    ['2026-11-24', compact, 50, 30, 5, 2],
    ['2026-11-25', action, 50, 30, 5, 2],
  ]);
  fs.unlinkSync(file);
  assert.deepEqual(scan(), buckets);
});

test('saved and live provider migration persists aliases without altering tokens or source logs', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-provider-migration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const history = path.join(root, 'history.json');
  const sessions = ['grimoire', 'codex', 'vertex', 'google-vertex'].map(name => session(name, name, [bucket('2026-11-12', 'gpt-6-luna')]));
  fs.writeFileSync(history, JSON.stringify({ version: 1, source: root, timeZone: 'Asia/Singapore', sessions, duplicateOwners: [] }));
  const folder = path.join(root, 'sessions');
  fs.mkdirSync(folder);
  const file = path.join(folder, 'live.jsonl');
  const original = [
    { type: 'session_meta', timestamp: '2026-11-12T00:00:00Z', payload: { id: 'live', model_provider: 'grimoire' } },
    { type: 'turn_context', payload: { model: 'gpt-6-luna' } },
    { type: 'event_msg', timestamp: '2026-11-12T00:01:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 100, output_tokens: 10 } } } },
  ].map(entry => JSON.stringify(entry)).join('\n') + '\n';
  fs.writeFileSync(file, original);
  const first = new UsageStore(root, 'Asia/Singapore', history).scan(true);
  assert.deepEqual(Object.fromEntries(first.sessions.map(row => [row.id, row.provider])), {
    live: 'cube', grimoire: 'cube', codex: 'openai', vertex: 'google', 'google-vertex': 'google',
  });
  for (const saved of sessions) assert.deepEqual(first.sessions.find(row => row.id === saved.id).buckets, saved.buckets);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  const persisted = JSON.parse(fs.readFileSync(history, 'utf8'));
  assert.ok(persisted.sessions.every(row => ['cube', 'openai', 'google'].includes(row.provider)));
  fs.unlinkSync(file);
  const restored = new UsageStore(root, 'Asia/Singapore', history).scan(true);
  assert.equal(restored.sessions.find(row => row.id === 'live').provider, 'cube');
  assert.deepEqual(restored.sessions.find(row => row.id === 'live').buckets, first.sessions.find(row => row.id === 'live').buckets);
});

test('database-only summaries inherit canonical supplier names when model_provider is available', t => {
  const { DatabaseSync } = require('node:sqlite');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-summary-providers-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(root, 'state_1.sqlite'));
  try {
    db.exec('CREATE TABLE threads (id TEXT, model TEXT, model_provider TEXT, tokens_used INTEGER)');
    const insert = db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)');
    for (const name of ['grimoire', 'codex', 'vertex']) insert.run(name, 'gpt-6-luna', name, 123);
  } finally { db.close(); }
  const result = new UsageStore(root).scan(true);
  assert.equal(result.metadataError, null);
  assert.deepEqual(result.retainedSummaries.map(row => [row.provider, row.tokens]), [['cube', 123], ['openai', 123], ['google', 123]]);
});

function bucket(day, model, units = 1) {
  return { day, model, input_tokens: 1e6 * units, cached_input_tokens: 2e5 * units,
    output_tokens: 1e5 * units, updates: 1, latestAt: `${day}T01:00:00Z` };
}
function session(id, provider, buckets, parentId = null) {
  return { id, title: id, cwd: 'D:/Example', provider, parentId, buckets, records: buckets.length,
    startedAt: '2026-11-11T00:00:00Z' };
}
function fixtureData() {
  return { today: '2026-11-12', timeZone: 'Asia/Singapore', scannedAt: '2026-11-12T02:00:00Z',
    source: 'fixture', files: 1, errors: [], identities: [], diagnostics: {},
    sessions: [
      session('mixed', 'transport', [bucket('2026-11-11', 'cube/gpt-6.1-sol'),
        bucket('2026-11-12', 'cube/gpt-6.1-sol', 2), bucket('2026-11-12', 'codex/gpt-6-luna', 3)]),
      session('child', 'transport', [bucket('2026-11-12', 'codex/gpt-6-luna')], 'mixed'),
      session('legacy', 'openai', [bucket('2026-11-12', 'gpt-6.1-sol', 0.5)]),
      session('unknown-provider', '', [bucket('2026-11-12', 'gpt-6.1-sol', 0.25)]),
    ],
    retainedSummaries: [
      { id: 'saved-cube', model: 'cube/gpt-6.1-sol', tokens: 17 },
      { id: 'saved-codex', model: 'codex/gpt-6-luna', tokens: 23 },
      { id: 'saved-unknown', model: 'gpt-6.1-sol', tokens: 31 },
    ] };
}
async function panel(data) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: '', textContent: '', innerHTML: '', style: {}, listeners: {},
      classList: { add() {}, toggle() {} }, addEventListener(type, callback) { this.listeners[type] = callback; },
      removeAttribute() {}, setAttribute() {} });
    return elements.get(id);
  }
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) element(id);
  for (const id of ['sort', 'trendMode', 'historyMode']) element(id).value = id === 'sort' ? 'tokens' : 'day';
  const context = vm.createContext({
    document: { getElementById: element, querySelectorAll: () => [], body: element('body'), addEventListener() {} },
    location: { pathname: '/codex' }, window: { UsagePeriods: require('./periods.js'), UsagePricing: Pricing },
    setInterval() {}, setTimeout() {}, fetch: async () => ({ ok: true, json: async () => data }),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8') + `
    globalThis.view = {
      groups: () => visibleGroups,
      trend: () => trendRows,
      update: value => { data = value; render(); },
    };
    download = (rows, name) => { globalThis.lastDownload = { rows, name }; };
  `, context);
  await new Promise(resolve => setImmediate(resolve));
  return { context, element, choose(supplier) { element('supplier').value = supplier; element('supplier').listeners.change(); } };
}
const tokens = stats => stats.input_tokens + stats.output_tokens;
const trendTotal = context => context.view.trend().reduce((total, row) => total + tokens(row.stats), 0);

test('supplier filter consistently scopes mixed sessions, child tasks, prices, trend and previous-period comparison', async () => {
  const { context, element, choose } = await panel(fixtureData());
  assert.equal(element('total').textContent, '7,425,000');
  for (const name of ['cube', 'openai', '未标注']) assert.ok(element('supplier').innerHTML.includes(`value="${name}"`));
  assert.ok(!element('supplier').innerHTML.includes('value="codex"'));
  assert.ok(!element('supplier').innerHTML.includes('transport'));

  choose('cube');
  assert.equal(element('total').textContent, '2,200,000');
  assert.equal(element('heroCost').textContent, '$5.24');
  assert.equal(element('totalDelta').textContent, '↑100.0%');
  assert.equal(element('taskcount').textContent, '1 task · 1 session');
  assert.equal(trendTotal(context), 2.2e6);
  assert.ok(!element('models').innerHTML.includes('codex/gpt-6-luna'));
  assert.equal(context.view.groups()[0].sessions[0].buckets.length, 1);
  context.setRange('week');
  assert.equal(element('supplier').value, 'cube');
  assert.equal(element('total').textContent, '3,300,000');
  assert.equal(trendTotal(context), 3.3e6);

  context.setRange('today');
  choose('openai');
  assert.equal(element('total').textContent, '4,950,000');
  assert.equal(element('heroCost').textContent, '$1.84');
  assert.equal(element('taskcount').textContent, '2 tasks · 3 sessions');
  assert.equal(element('totalDelta').textContent, 'No prior data');
  assert.equal(trendTotal(context), 4.95e6);
  context.setRange('all');
  assert.ok(element('compareRange').textContent.startsWith('2026-11-12 – 2026-11-12'));
  assert.equal(element('historyCoverage').textContent, '· Earliest 2026-11-12');

  choose('未标注');
  assert.equal(element('total').textContent, '275,000');
  choose('');
  assert.equal(element('total').textContent, '8,525,000');
});

test('merged supplier filters and CSV exports include old names, Google resource IDs and retained summaries', async () => {
  const data = fixtureData();
  data.sessions = [
    session('old-cube', 'grimoire', [bucket('2026-11-12', 'gpt-6.1-sol')]),
    session('prefixed-cube', 'transport', [bucket('2026-11-12', 'grimoire/gpt-6.1-sol')]),
    session('new-cube', 'cube', [bucket('2026-11-12', 'cube/gpt-6.1-sol')]),
    session('mixed-google', 'openai', [bucket('2026-11-11', 'vertex/gemini-4-hydrogen'),
      bucket('2026-11-12', 'google/models/gemini-4-hydrogen'), bucket('2026-11-12', 'google-vertex/gemini-4-hydrogen')]),
    session('old-google', 'vertex', [bucket('2026-11-12', 'gemini-4-hydrogen')]),
  ];
  data.retainedSummaries = [{ id: 'retained-old-cube', provider: 'grimoire', model: 'gpt-6.1-sol', tokens: 17 },
    { id: 'retained-vertex', provider: 'google-vertex', model: 'gemini-4-hydrogen', tokens: 23 }];
  const { context, element, choose } = await panel(data);
  for (const alias of ['grimoire', 'codex', 'vertex', 'google-vertex']) assert.ok(!element('supplier').innerHTML.includes(`value="${alias}"`));
  choose('cube');
  assert.equal(element('total').textContent, '3,300,000');
  context.exportCsv();
  assert.equal(context.lastDownload.rows.length, 5);
  assert.ok(context.lastDownload.rows.slice(1).every(row => row.at(-1) === 'cube'));
  assert.equal(context.lastDownload.rows.at(-1)[7], 17);
  choose('google');
  assert.equal(element('total').textContent, '3,300,000');
  assert.equal(element('heroCost').textContent, '$5.90');
  assert.equal(element('totalDelta').textContent, '↑200.0%');
  assert.equal(trendTotal(context), 3.3e6);
  assert.equal(element('pricingCoverage').textContent, 'All priced');
  context.exportCsv();
  assert.equal(context.lastDownload.rows.length, 4);
  assert.ok(context.lastDownload.rows.slice(1).every(row => row.at(-1) === 'google'));
  assert.equal(context.lastDownload.rows.at(-1)[7], 23);
  element('exportSummary').listeners.click();
  assert.equal(context.lastDownload.rows[1][3], 3.3e6);
  assert.equal(context.lastDownload.rows[1].at(-1), 'google');
  assert.equal(element('geminiPricingSource').href, Pricing.geminiSource);
  assert.ok(element('geminiPricingNote').textContent.includes('2026-12-01'));
});

test('task and summary CSV exports contain only the selected supplier, with matching totals and columns', async () => {
  const { context, element, choose } = await panel(fixtureData());
  choose('cube');
  context.exportCsv();
  const rows = context.lastDownload.rows;
  assert.equal(rows.length, 3); // Header, one detailed session, one retained summary.
  assert.equal(rows[0].at(-1), 'Provider');
  for (const row of rows.slice(1)) {
    assert.equal(row.length, rows[0].length);
    assert.equal(row.at(-1), 'cube');
  }
  assert.equal(rows[1][4], 'cube/gpt-6.1-sol');
  assert.equal(rows[1][7], 2.2e6);
  assert.equal(rows[1][16], 5.24);
  assert.equal(rows[2][7], 17);
  element('exportSummary').listeners.click();
  const summary = context.lastDownload.rows;
  assert.equal(summary[0].at(-1), 'Provider');
  assert.equal(summary[1][3], 2.2e6);
  assert.equal(summary[1].at(-1), 'cube');
  assert.equal(summary[1].length, summary[0].length);
});

test('language selector defaults to English and switches between registered languages', async () => {
  const { context, element, choose } = await panel(fixtureData());
  assert.equal(element('langSelect').value, 'en');
  assert.ok(element('langSelect').innerHTML.includes('<option value="en">English</option>'));
  assert.ok(element('langSelect').innerHTML.includes('<option value="zh-CN">简体中文</option>'));
  assert.equal(element('pricingSource').textContent, 'OpenAI Official Rates');
  assert.ok(element('supplier').innerHTML.includes('>Unlabeled</option>'));

  element('langSelect').listeners.change({ target: { value: 'zh-CN' } });
  assert.equal(element('langSelect').value, 'zh-CN');
  assert.equal(element('pricingSource').textContent, 'OpenAI 官方单价');
  assert.ok(element('supplier').innerHTML.includes('>未标注</option>'));
  choose('cube');
  assert.equal(element('taskcount').textContent, '1 个任务 · 1 个会话');
  context.exportCsv();
  assert.equal(context.lastDownload.rows[0].at(-1), '供应商');

  element('langSelect').listeners.change({ target: { value: 'en' } });
  assert.equal(element('langSelect').value, 'en');
  assert.equal(element('taskcount').textContent, '1 task · 1 session');
});

test('supplier choice survives refresh and combines with search, empty ranges and new suppliers', async () => {
  const data = fixtureData(), { context, element, choose } = await panel(data);
  choose('cube');
  data.sessions.push(session('new-supplier', 'transport', [bucket('2026-11-12', 'agentrouter/gpt-6.1-sol')]));
  context.view.update(data);
  assert.equal(element('supplier').value, 'cube');
  assert.ok(element('supplier').innerHTML.includes('value="agentrouter"'));
  assert.equal(element('total').textContent, '2,200,000');
  element('search').value = 'legacy';
  element('search').listeners.input();
  assert.equal(element('total').textContent, '0');
  element('search').value = 'mixed';
  element('search').listeners.input();
  assert.equal(element('total').textContent, '2,200,000');
  element('search').value = '';
  element('from').value = '2026-10-01';
  element('to').value = '2026-10-02';
  element('from').listeners.change();
  assert.equal(element('total').textContent, '0');
  assert.equal(element('heroCost').textContent, '—');
  assert.equal(trendTotal(context), 0);
  assert.equal(element('supplier').value, 'cube');
});

test('polling with unchanged usage keeps the rendered DOM and only refreshes the status time', async () => {
  const data = fixtureData(), { context, element } = await panel(data);
  element('tasks').innerHTML = 'kept';
  data.scannedAt = '2026-11-12T02:00:05Z';
  await context.refresh();
  assert.equal(element('tasks').innerHTML, 'kept');
  assert.ok(element('status').textContent.length > 0);
  data.sessions.push(session('fresh', 'cube', [bucket('2026-11-12', 'cube/gpt-6.1-sol')]));
  await context.refresh();
  assert.notEqual(element('tasks').innerHTML, 'kept');
  assert.equal(element('total').textContent, '8,525,000');
});

test('backend fallback titles follow the selected language', async () => {
  const data = fixtureData();
  data.sessions = [session('abcdef123456', 'openai', [bucket('2026-11-12', 'gpt-6.1-sol')])];
  data.sessions[0].title = '任务 abcdef12';
  const { context, element } = await panel(data);
  assert.equal(context.view.groups()[0].title, 'Task abcdef12');
  element('langSelect').listeners.change({ target: { value: 'zh-CN' } });
  assert.equal(context.view.groups()[0].title, '任务 abcdef12');
});
