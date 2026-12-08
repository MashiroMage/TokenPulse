'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { ClaudeUsageStore, normalizeUsage } = require('./claude-usage.cjs');
const { UsageStore } = require('./usage-core.cjs');
const Pricing = require('./claude-pricing.js');
const { desktopProjects, readDesktopUsage } = require('./claude-desktop.cjs');
const secret = 'PRIVATE_CONVERSATION_MUST_NOT_BE_SAVED';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-usage-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'projects', 'test-project');
  fs.mkdirSync(project, { recursive: true });
  return { root, project, history: path.join(root, 'data', 'history.json') };
}
function line(id, usage, overrides = {}) {
  return { type: 'assistant', sessionId: 'main', cwd: 'D:/Example', timestamp: '2026-11-02T16:01:00.000Z',
    uuid: `entry-${id}`, message: { id, model: 'claude-sonnet-4-6', usage, content: [{ type: 'text', text: secret }] }, ...overrides };
}
function write(file, entries) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, entries.map(entry => typeof entry === 'string' ? entry : JSON.stringify(entry)).join('\n') + '\n');
}
const totals = data => data.sessions.flatMap(s => s.buckets).reduce((sum, b) => sum + b.input_tokens + b.output_tokens, 0);

test('normalizes cache reads and both write TTLs into disjoint input categories', () => {
  assert.deepEqual(normalizeUsage({ input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 100,
    cache_creation_input_tokens: 50, cache_creation: { ephemeral_5m_input_tokens: 30, ephemeral_1h_input_tokens: 20 } }), {
    input_tokens: 160, output_tokens: 7, cached_input_tokens: 100, cache_write_input_tokens: 50,
    cache_write_1h_input_tokens: 20, reasoning_output_tokens: 0,
  });
  assert.equal(normalizeUsage({ input_tokens: -2, cache_read_input_tokens: 'bad', output_tokens: Infinity }).input_tokens, 0);
});

test('deduplicates content blocks and fork copies, updates streaming usage, groups models by local day', t => {
  const f = fixture(t), file = path.join(f.project, 'main.jsonl');
  write(file, [
    { type: 'user', sessionId: 'main', timestamp: '2026-11-02T15:00:00.000Z', message: { content: secret } },
    { type: 'custom-title', sessionId: 'main', customTitle: '测试任务' },
    line('one', { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 }),
    line('one', { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 }),
    line('two', { input_tokens: 20, output_tokens: 3 }, { timestamp: '2026-11-02T15:59:59.000Z', message: { id: 'two', model: 'claude-opus-4-6', usage: { input_tokens: 20, output_tokens: 3 } } }),
    line('synthetic', { input_tokens: 999 }, { message: { id: 'synthetic', model: '<synthetic>', usage: { input_tokens: 999 } } }),
    '{"type": broken}',
  ]);
  write(path.join(f.project, 'fork.jsonl'), [line('one', { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 }, { sessionId: 'fork', timestamp: '2026-11-03T01:00:00.000Z' })]);
  const store = new ClaudeUsageStore(f.root), data = store.scan(true);
  const main = data.sessions.find(s => s.id === 'main');
  assert.equal(totals(data), 190);
  assert.equal(main.title, '测试任务');
  assert.equal(main.records, 2);
  assert.deepEqual(main.buckets.map(b => b.day), ['2026-11-02', '2026-11-03']);
  assert.equal(main.buckets[1].output_tokens, 7);
  assert.equal(data.diagnostics.duplicateSnapshots, 1);
  assert.equal(data.diagnostics.malformed, 1);
  fs.appendFileSync(file, JSON.stringify(line('one', { input_tokens: 10, output_tokens: 9, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 })) + '\n');
  assert.equal(totals(store.scan(true)), 192);
  assert.equal(totals(store.scan(true)), 192);
});

test('keeps nested and legacy subagents separate from their parent session', t => {
  const f = fixture(t);
  write(path.join(f.project, 'main.jsonl'), [line('parent', { input_tokens: 10, output_tokens: 1 })]);
  write(path.join(f.project, 'main', 'subagents', 'agent-worker.jsonl'), [line('child', { input_tokens: 20, output_tokens: 2 }, { isSidechain: true })]);
  write(path.join(f.project, 'agent-old.jsonl'), [line('old-child', { input_tokens: 30, output_tokens: 3 }, { isSidechain: true })]);
  const data = new ClaudeUsageStore(f.root).scan(true);
  assert.equal(data.sessions.length, 3);
  for (const id of ['main:agent-worker', 'main:agent-old']) assert.equal(data.sessions.find(s => s.id === id).parentId, 'main');
  assert.equal(data.sessions.find(s => s.id === 'main').records, 1);
  assert.equal(totals(data), 66);
});

test('a fuller Claude fork snapshot contributes once, to the original session and day', t => {
  const f = fixture(t);
  const parent = path.join(f.project, 'main.jsonl');
  const fork = path.join(f.project, 'fork.jsonl');
  write(parent, [line('shared', { input_tokens: 10, output_tokens: 2 }, { timestamp: '2026-11-02T15:59:00Z' })]);
  write(fork, [line('shared', { input_tokens: 10, output_tokens: 8 }, { sessionId: 'fork' }),
    line('unique', { input_tokens: 4, output_tokens: 3 }, { sessionId: 'fork' }),
  ]);
  const openStore = () => new ClaudeUsageStore(f.root, 'Asia/Singapore', f.history);
  const assertUsage = data => {
    assert.equal(totals(data), 25);
    assert.equal(data.diagnostics.duplicateSnapshots, 1);
    assert.deepEqual(data.sessions.map(s => [s.id, ...s.buckets.map(b => [b.day, b.output_tokens])]), [
      ['main', ['2026-11-02', 8]], ['fork', ['2026-11-03', 3]],
    ]);
  };
  assertUsage(openStore().scan(true));
  fs.unlinkSync(fork);
  assertUsage(openStore().scan(true));
});

test('reads appended UTF-8 lines once and waits for partial lines to finish', t => {
  const f = fixture(t), file = path.join(f.project, 'main.jsonl');
  const buffer = Buffer.from(JSON.stringify({ type: 'custom-title', sessionId: 'main', customTitle: '中文任务' }) + '\n' + JSON.stringify(line('one', { input_tokens: 3, output_tokens: 2 })) + '\n');
  const split = buffer.indexOf(Buffer.from('中文')) + 1;
  fs.writeFileSync(file, buffer.subarray(0, split));
  const store = new ClaudeUsageStore(f.root);
  assert.equal(totals(store.scan(true)), 0);
  fs.appendFileSync(file, buffer.subarray(split, buffer.length - 1));
  assert.equal(totals(store.scan(true)), 0);
  fs.appendFileSync(file, '\n');
  const data = store.scan(true);
  assert.equal(totals(data), 5);
  assert.equal(data.sessions.find(s => s.id === 'main').title, '中文任务');
  assert.equal(totals(store.scan(true)), 5);
});

test('retains numeric history and indexed titles after deletion and restart without persisting bodies', t => {
  const f = fixture(t), file = path.join(f.project, 'main.jsonl');
  write(file, [line('one', { input_tokens: 10, output_tokens: 7 })]);
  fs.writeFileSync(path.join(f.project, 'sessions-index.json'), JSON.stringify({ entries: [{ sessionId: 'main', summary: '索引任务名', firstPrompt: secret }] }));
  const first = new ClaudeUsageStore(f.root, 'Asia/Singapore', f.history).scan(true);
  assert.equal(first.sessions[0].title, '索引任务名');
  const saved = fs.readFileSync(f.history, 'utf8');
  assert.ok(!saved.includes(secret));
  fs.rmSync(f.project, { recursive: true });
  const restored = new ClaudeUsageStore(f.root, 'Asia/Singapore', f.history).scan(true);
  assert.equal(totals(restored), 17);
  assert.equal(restored.sessions[0].title, '索引任务名');
  assert.equal(restored.sessions[0].usageSource, 'saved');
  write(file, [line('one', { input_tokens: 10, output_tokens: 7 }), line('two', { input_tokens: 1, output_tokens: 2 })]);
  assert.equal(totals(new ClaudeUsageStore(f.root, 'Asia/Singapore', f.history).scan(true)), 20);
});

test('survives log truncation without losing prior usage or counting an existing message again', t => {
  const f = fixture(t), file = path.join(f.project, 'main.jsonl');
  write(file, [line('one', { input_tokens: 10, output_tokens: 1 }), line('two', { input_tokens: 20, output_tokens: 2 })]);
  const store = new ClaudeUsageStore(f.root);
  assert.equal(totals(store.scan(true)), 33);
  write(file, [line('two', { input_tokens: 20, output_tokens: 2 })]);
  assert.equal(totals(store.scan(true)), 33);
});

test('reads a same-size replacement and a rewritten log that grows past the old cursor', t => {
  const f = fixture(t), file = path.join(f.project, 'main.jsonl');
  write(file, [line('first', { input_tokens: 10, output_tokens: 1 })]);
  const store = new ClaudeUsageStore(f.root);
  assert.equal(totals(store.scan(true)), 11);
  const replacement = `${file}.tmp`;
  write(replacement, [line('other', { input_tokens: 20, output_tokens: 2 })]);
  assert.equal(fs.statSync(replacement).size, fs.statSync(file).size);
  fs.renameSync(replacement, file);
  assert.equal(totals(store.scan(true)), 33);
  write(file, [line('third', { input_tokens: 30, output_tokens: 3 }), line('final', { input_tokens: 40, output_tokens: 4 })]);
  assert.equal(totals(store.scan(true)), 110);
  assert.equal(totals(store.scan(true)), 110);
});

test('an absent Claude directory returns a usable empty result', t => {
  const f = fixture(t), data = new ClaudeUsageStore(path.join(f.root, 'missing')).scan(true);
  assert.deepEqual(data.sessions, []);
  assert.deepEqual(data.errors, []);
  assert.equal(data.files, 0);
});

test('estimates read, 5-minute write, 1-hour write and output independently; unknown models remain unpriced', () => {
  const stats = normalizeUsage({ input_tokens: 1e6, cache_read_input_tokens: 2e6, cache_creation_input_tokens: 3e6,
    cache_creation: { ephemeral_5m_input_tokens: 1e6, ephemeral_1h_input_tokens: 2e6 }, output_tokens: 1e6 });
  const cost = Pricing.estimate('claude-sonnet-4-5-20250929', stats);
  assert.equal(cost.input, 3); assert.equal(cost.cached, 0.6); assert.equal(cost.write, 15.75); assert.equal(cost.output, 15);
  assert.equal(cost.total, 34.35);
  const result = Pricing.estimateModels(new Map([['claude-sonnet-4-6', stats], ['relay-custom', stats]]));
  assert.equal(result.total, 34.35); assert.equal(result.unpricedTokens, 7e6); assert.equal(result.pricedTokens, 7e6);
  assert.equal(Pricing.estimate('relay-claude-sonnet-4-6', stats), null);
  assert.equal(Pricing.estimate('claude-haiku-test-fixture', stats), null);
});

test('shared incremental reader preserves Codex cumulative-delta behavior', t => {
  const f = fixture(t);
  write(path.join(f.root, 'sessions', 'codex.jsonl'), [
    { type: 'session_meta', timestamp: '2026-11-03T00:00:00Z', payload: { id: 'codex-test', cwd: 'D:/Example' } },
    { type: 'turn_context', payload: { model: 'gpt-5.3-codex' } },
    ...[100, 150, 150].map(input => ({ type: 'event_msg', timestamp: '2026-11-03T00:01:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, output_tokens: 20 } } } })),
  ]);
  const store = new UsageStore(f.root);
  assert.equal(totals(store.scan(true)), 170);
  assert.equal(totals(store.scan(true)), 170);
});

test('desktop cache preserves real zero versus missing percentages without exposing account identifiers', t => {
  const f = fixture(t), file = path.join(f.root, 'plan-usage-history.json');
  const samples = [
    { t: 1000, org: 'private-account-a', u: { fh: 90, sd: 80 } },
    { t: 2000, org: 'private-account-b', u: { fh: 0, sd: 47 } },
    { t: 3000, org: 'private-account-b', u: { sd: 48 } },
  ];
  fs.writeFileSync(file, JSON.stringify({ version: 2, samples: samples.slice(0, 2) }));
  let result = readDesktopUsage([f.root]);
  assert.equal(result.fiveHourPercent, 0);
  assert.equal(result.sevenDayPercent, 47);
  assert.equal(result.scope, 'subscription');
  assert.ok(!JSON.stringify(result).includes('private-account'));
  fs.writeFileSync(file, JSON.stringify({ version: 2, samples }));
  result = readDesktopUsage([f.root]);
  assert.equal(result.fiveHourPercent, null);
  assert.equal(result.sevenDayPercent, 48);
});

test('desktop cache selects newest timestamp across profiles and handles corrupt or unsupported caches', t => {
  const f = fixture(t), other = path.join(f.root, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(f.root, 'plan-usage-history.json'), JSON.stringify({ version: 2, samples: [{ t: 4000, org: 'a', u: {} }, { t: 4500, org: 'b', u: { fh: 9 } }, { t: 5000, org: 'a', u: { fh: 5, sd: 47 } }] }));
  fs.writeFileSync(path.join(other, 'plan-usage-history.json'), JSON.stringify({ version: 2, samples: [{ t: 3000, u: { fh: 10, sd: 20 } }] }));
  assert.equal(readDesktopUsage([f.root, other]).sevenDayPercent, 47);
  // The trend keeps only the newest account's samples that carry a percentage.
  assert.deepEqual(readDesktopUsage([f.root, other]).history, [{ t: 5000, fh: 5, sd: 47 }]);
  fs.writeFileSync(path.join(f.root, 'plan-usage-history.json'), 'partially written');
  assert.equal(readDesktopUsage([f.root, other]).sevenDayPercent, 20);
  fs.writeFileSync(path.join(other, 'plan-usage-history.json'), JSON.stringify({ version: 99, samples: [{ t: 3000, u: { sd: 50 } }] }));
  assert.equal(readDesktopUsage([f.root, other]), null);
});

test('desktop cache supports older snapshots and keeps a Cowork-specific limit separate from shared usage', t => {
  const f = fixture(t), file = path.join(f.root, 'plan-usage-history.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, samples: [{ t: 1000, fh: 0, sd: 35 }, { t: 2000, fh: null, sd: 40 }] }));
  let result = readDesktopUsage([f.root]);
  assert.equal(result.fiveHourPercent, null);
  assert.equal(result.sevenDayPercent, 40);
  assert.equal(result.coworkSevenDayPercent, null);
  fs.writeFileSync(file, JSON.stringify({ version: 2, samples: [{ t: 3000, u: { fh: 5, sd: 47, cw: 12 } }] }));
  result = readDesktopUsage([f.root]);
  assert.equal(result.sevenDayPercent, 47);
  assert.equal(result.coworkSevenDayPercent, 12);
});

test('desktop Code transcripts and CLI transcripts merge once, independently of Cowork subscription percentages', t => {
  const f = fixture(t), desktop = path.join(f.root, 'desktop');
  const project = path.join(desktop, 'claude-code-sessions', 'account', 'org', 'session', '.claude', 'projects', 'workspace');
  write(path.join(project, 'main.jsonl'), [line('shared', { input_tokens: 10, output_tokens: 2 })]);
  write(path.join(f.project, 'main.jsonl'), [line('shared', { input_tokens: 10, output_tokens: 2 })]);
  fs.writeFileSync(path.join(desktop, 'plan-usage-history.json'), JSON.stringify({ version: 2, samples: [{ t: 2000, u: { fh: 5, sd: 47 } }] }));
  const store = new ClaudeUsageStore(f.root, 'Asia/Singapore', null, { desktopRoots: [desktop] });
  const data = store.scan(true);
  assert.equal(data.files, 2);
  assert.equal(totals(data), 12);
  assert.equal(data.desktopUsage.sevenDayPercent, 47);
  assert.equal(data.tokenDetailAvailable, true);
  assert.deepEqual(desktopProjects([desktop]), [path.dirname(project)]);
});

test('Cowork subscription usage does not manufacture missing Token data', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.root, 'plan-usage-history.json'), JSON.stringify({ version: 2, samples: [{ t: 2000, u: { fh: 5, sd: 47 } }] }));
  const data = new ClaudeUsageStore(f.root, 'Asia/Singapore', null, { desktopRoots: [f.root] }).scan(true);
  assert.equal(data.desktopUsage.fiveHourPercent, 5);
  assert.equal(data.desktopUsage.sevenDayPercent, 47);
  assert.equal(data.tokenDetailAvailable, false);
  assert.deepEqual(data.sessions, []);
});

test('Claude page renders Cowork quota and unavailable Token details, then recovers when Code logs appear', async t => {
  const f = fixture(t), elements = new Map();
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: '', textContent: '', innerHTML: '', style: {}, hidden: id === 'desktopUsage',
      classList: { add() {}, toggle() {} }, addEventListener() {}, removeAttribute() {}, setAttribute() {} });
    return elements.get(id);
  }
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) element(id);
  for (const [id, value] of [['sort', 'tokens'], ['trendMode', 'day'], ['historyMode', 'day']]) element(id).value = value;
  const fixtureData = new ClaudeUsageStore(f.root).scan(true);
  fixtureData.desktopUsage = { fiveHourPercent: 5, sevenDayPercent: 47, recordedAt: '2026-11-03T07:10:55Z', source: 'desktop-cache' };
  const context = vm.createContext({
    document: { getElementById: element, querySelectorAll: () => [], body: element('body'), addEventListener() {} },
    location: { pathname: '/claude' }, window: { UsagePeriods: require('./periods.js'), UsagePricing: require('./pricing.js'), ClaudePricing: Pricing },
    setInterval() {}, setTimeout() {}, fetch: async () => ({ ok: true, json: async () => fixtureData }),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8') + '\nglobalThis.updateFixture = value => { data = value; render(); };', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element('desktopUsage').hidden, false);
  assert.equal(element('desktopFiveHour').textContent, '5%');
  assert.equal(element('desktopSevenDay').textContent, '47%');
  assert.equal(element('desktopCoworkLimit').hidden, true);
  assert.equal(element('tokenEmpty').hidden, false);
  assert.equal(element('tokenSections').hidden, true);
  assert.equal(element('export').disabled, true);
  write(path.join(f.project, 'main.jsonl'), [line('one', { input_tokens: 10, output_tokens: 2 }, { timestamp: new Date().toISOString() })]);
  const withCode = new ClaudeUsageStore(f.root).scan(true);
  withCode.desktopUsage = fixtureData.desktopUsage;
  withCode.desktopUsage.coworkSevenDayPercent = 12;
  context.updateFixture(withCode);
  assert.equal(element('total').textContent, '12');
  assert.equal(element('desktopSevenDay').textContent, '47%');
  assert.equal(element('desktopCoworkLimit').hidden, false);
  assert.equal(element('desktopCoworkSevenDay').textContent, '12%');
  assert.equal(element('tokenSections').hidden, false);
  assert.equal(element('tokenEmpty').hidden, true);
});
