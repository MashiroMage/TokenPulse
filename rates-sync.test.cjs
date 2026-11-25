'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const UsagePricing = require('./pricing.js');
const ClaudePricing = require('./claude-pricing.js');
const AntigravityPricing = require('./antigravity-pricing.js');
const {
  LITELLM_URL,
  OPENROUTER_URL,
  extractRatesFromLiteLLM,
  extractRatesFromOpenRouter,
  readCustomRates,
  syncCustomRates,
  updateRepoPricingFiles,
} = require('./rates-sync.cjs');

test('extractRatesFromLiteLLM accepts new official models, ignores built-ins, relay aliases and non-chat modes', () => {
  const payload = {
    sample_spec: { input_cost_per_token: 0.001, output_cost_per_token: 0.002 },
    'gpt-6.2-sol': { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: 0.000099, output_cost_per_token: 0.000099 },
    'gpt-6.5-nova': { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: 0.000003, cache_read_input_token_cost: 0.0000003, output_cost_per_token: 0.000015 },
    'gpt-6.5-nova-batch': { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: 0.0000015, output_cost_per_token: 0.0000075 },
    'text-embedding-4': { litellm_provider: 'openai', mode: 'embedding', input_cost_per_token: 0.0000001, output_cost_per_token: 0 },
    'gemini/gemini-4.5-pro': { litellm_provider: 'gemini', mode: 'chat', input_cost_per_token: 0.0000025, cache_read_input_token_cost: 0.00000025, output_cost_per_token: 0.0000125 },
    'anthropic/claude-sonnet-4-8-20261201': { litellm_provider: 'anthropic', mode: 'chat', input_cost_per_token: 0.000003, cache_read_input_token_cost: 0.0000003, cache_creation_input_token_cost: 0.00000375, output_cost_per_token: 0.000015 },
    'relay/claude-sonnet-4-8': { litellm_provider: 'custom', mode: 'chat', input_cost_per_token: 0.000009, output_cost_per_token: 0.00009 },
  };
  const extracted = extractRatesFromLiteLLM(payload);
  assert.deepEqual(extracted.codex, {
    'gpt-6.5-nova': { input: 3, cached: 0.3, output: 15 },
    'gemini-4.5-pro': { input: 2.5, cached: 0.25, output: 12.5 },
  });
  assert.deepEqual(extracted.claude, {
    'claude-sonnet-4-8': { input: 3, cached: 0.3, output: 15, write: 3.75, write1h: 6 },
  });
});

test('syncCustomRates persists extra rates, falls back to OpenRouter, and preserves built-in priority', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rates-sync-test-'));
  t.after(() => {
    UsagePricing.setExtraRates({});
    ClaudePricing.setExtraRates({});
    fs.rmSync(root, { recursive: true, force: true });
  });
  const filePath = path.join(root, 'data', 'custom-rates.json');
  const openRouterPayload = {
    data: [
      { id: 'openai/gpt-6.2-sol', pricing: { prompt: '0.99', completion: '0.99' } },
      { id: 'openai/gpt-6.5-nova', pricing: { prompt: '0.000004', completion: '0.000016', input_cache_read: '0.0000004' } },
      { id: 'google/gemini-4.5-flash', pricing: { prompt: '0.000001', completion: '0.000004', input_cache_read: '0.0000001' } },
      { id: 'anthropic/claude-opus-5-8', pricing: { prompt: '0.000005', completion: '0.000025', input_cache_read: '0.0000005', input_cache_write: '0.00000625' } },
    ],
  };
  const fetchImpl = async url => {
    if (url === LITELLM_URL) return { ok: false, status: 503 };
    if (url === OPENROUTER_URL) return { ok: true, json: async () => openRouterPayload };
    throw new Error(`Unexpected URL: ${url}`);
  };
  const synced = await syncCustomRates({ filePath, fetchImpl });
  assert.equal(synced.source, OPENROUTER_URL);
  assert.equal(synced.addedCount, 3);
  assert.equal(synced.totalExtraCount, 3);

  // Built-in pricing stays untouched even if upstream listed gpt-6.2-sol.
  assert.equal(UsagePricing.rates['gpt-6.2-sol'].input, 2);
  // Newly synced models work across Codex, Claude and Antigravity suffix normalization.
  const stats = { input_tokens: 1e6, cached_input_tokens: 0, output_tokens: 1e6 };
  assert.equal(UsagePricing.estimate('cube/gpt-6.5-nova', stats).total, 20);
  assert.equal(AntigravityPricing.estimate('claude-opus-5-8-thinking', stats).total, 30);

  // Reloading from disk restores the synced extra rates offline.
  UsagePricing.setExtraRates({});
  ClaudePricing.setExtraRates({});
  const reloaded = readCustomRates(filePath);
  assert.equal(Object.keys(reloaded.codex).length, 2);
  assert.equal(UsagePricing.estimate('gpt-6.5-nova', stats).total, 20);
});

test('updateRepoPricingFiles updates only SYNCED RATES markers in pricing.js and claude-pricing.js', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-rates-update-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.copyFileSync(path.join(__dirname, 'pricing.js'), path.join(root, 'pricing.js'));
  fs.copyFileSync(path.join(__dirname, 'claude-pricing.js'), path.join(root, 'claude-pricing.js'));

  const payload = {
    'gpt-6.8-test': { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: 0.000002, cache_read_input_token_cost: 0.0000002, output_cost_per_token: 0.00001 },
    'claude-sonnet-6-0': { litellm_provider: 'anthropic', mode: 'chat', input_cost_per_token: 0.000003, cache_read_input_token_cost: 0.0000003, output_cost_per_token: 0.000015 },
  };
  const result = await updateRepoPricingFiles({
    rootDir: root,
    fetchImpl: async () => ({ ok: true, json: async () => payload }),
  });
  assert.equal(result.changed, true);
  assert.equal(result.codexCount, 1);
  assert.equal(result.claudeCount, 1);
  assert.ok(fs.readFileSync(path.join(root, 'pricing.js'), 'utf8').includes("['gpt-6.8-test', 2, 0.2, 10]"));
  assert.ok(fs.readFileSync(path.join(root, 'claude-pricing.js'), 'utf8').includes("['claude-sonnet-6-0', 3, 0.3, 15]"));
});

test('Sync Rates UI button fetches /api/sync-rates and prices previously unpriced models', async t => {
  t.after(() => {
    UsagePricing.setExtraRates({});
    ClaudePricing.setExtraRates({});
  });
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', innerHTML: '', style: {}, listeners: {}, disabled: false,
      classList: { add() {}, toggle() {} }, addEventListener(type, cb) { this.listeners[type] = cb; },
      removeAttribute() {}, setAttribute() {},
    });
    return elements.get(id);
  }
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) element(id);
  for (const [id, value] of [['sort', 'tokens'], ['trendMode', 'day'], ['historyMode', 'day']]) element(id).value = value;

  const usagePayload = {
    today: '2026-11-25', timeZone: 'Asia/Singapore', scannedAt: '2026-11-25T01:00:00Z',
    source: 'fixture', files: 1, errors: [], identities: [], diagnostics: {}, retainedSummaries: [],
    sessions: [{
      id: 'new-model-session', title: 'New Model', cwd: 'D:/Repo', provider: 'openai', parentId: null,
      startedAt: '2026-11-25T00:00:00Z', records: 1,
      buckets: [{ day: '2026-11-25', model: 'gpt-6.5-nova', input_tokens: 1e6, cached_input_tokens: 0, output_tokens: 1e6, updates: 1, latestAt: '2026-11-25T01:00:00Z' }],
    }],
  };
  const syncPayload = {
    updatedAt: '2026-11-25T01:05:00Z',
    addedCount: 1,
    codex: { 'gpt-6.5-nova': { input: 3, cached: 0.3, output: 15 } },
    claude: {},
  };
  const context = vm.createContext({
    document: { getElementById: element, querySelectorAll: () => [], body: element('body'), addEventListener() {} },
    location: { pathname: '/codex' },
    window: { UsagePeriods: require('./periods.js'), UsagePricing },
    setInterval() {}, setTimeout() {},
    fetch: async url => {
      if (url === '/api/rates') return { ok: true, json: async () => ({ codex: {}, claude: {}, updatedAt: null }) };
      if (url === '/api/sync-rates') return { ok: true, json: async () => syncPayload };
      return { ok: true, json: async () => usagePayload };
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(element('heroCost').textContent, '—');
  assert.equal(element('pricingCoverage').textContent, '2.00M tokens unpriced');

  await element('syncRates').listeners.click();
  assert.equal(element('heroCost').textContent, '$18.00');
  assert.equal(element('pricingCoverage').textContent, 'All priced');
  assert.equal(element('ratesSyncStatus').textContent, 'Synced +1 new (1 extra)');
});
