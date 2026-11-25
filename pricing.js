(function (scope) {
  'use strict';
  // Official Standard text-token rates, USD per million tokens.
  // GPT-6.2 checked 2026-11-18; other OpenAI rates checked 2026-10-26; Gemini checked 2026-11-16.
  // Carbon and Argon use the promotional rates through 2026-11-30.
  // A supplier/model ID uses the base model's rate; unlisted models remain unpriced.
  const rates = Object.freeze(Object.fromEntries([
    ['gpt-6.2-astra', 8, 0.4, 40],
    ['gpt-6.2-sol', 2, 0.1, 10],
    ['gpt-6-astra', 10, 1, 50],
    ['gpt-6.1-sol', 2, 0.1, 10],
    ['gpt-6-sol', 2, 0.2, 10],
    ['gpt-6-luna', 0.1, 0.01, 0.5],
    ['gpt-5.6-sol', 4, 0.4, 20],
    ['gpt-5.6-terra', 2, 0.2, 12],
    ['gpt-5.6-luna', 0.2, 0.02, 1.2],
    ['gpt-5.3-codex', 1.75, 0.175, 14],
    ['gemini-4-carbon', 2, 0.1, 10],
    ['gemini-4-argon', 2, 0.1, 10],
    ['gemini-4-hydrogen', 1.5, 0.075, 7.5],
    // BEGIN SYNCED RATES
    // END SYNCED RATES
  ].map(([model, input, cached, output]) => [model, Object.freeze({ input, cached, output })])));
  let extraRates = Object.freeze({});
  function validRate(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  }
  function setExtraRates(entries) {
    const clean = {};
    if (entries && typeof entries === 'object') {
      for (const [model, rate] of Object.entries(entries)) {
        if (!model || Object.hasOwn(rates, model) || !rate || typeof rate !== 'object') continue;
        if (!validRate(rate.input) || !validRate(rate.output)) continue;
        const cached = validRate(rate.cached) ? rate.cached : rate.input;
        clean[model] = Object.freeze({ input: rate.input, cached, output: rate.output });
      }
    }
    extraRates = Object.freeze(clean);
    return extraRates;
  }
  function getExtraRates() { return extraRates; }
  const providerAliases = Object.freeze({
    grimoire: 'cube', cube: 'cube', codex: 'openai', openai: 'openai',
    vertex: 'google', 'google-vertex': 'google', google: 'google',
  });
  function normalizeProvider(value) {
    const provider = String(value ?? '').trim(), key = provider.toLowerCase();
    return Object.hasOwn(providerAliases, key) ? providerAliases[key] : provider;
  }
  function splitModel(value, fallbackProvider = '') {
    const id = String(value ?? '').trim();
    const slash = id.indexOf('/');
    const qualified = slash > 0 && !id.startsWith('models/');
    const provider = normalizeProvider(qualified ? id.slice(0, slash) : fallbackProvider) || '未标注';
    let model = qualified ? id.slice(slash + 1).trim() : id;
    if (provider === 'google' || !qualified) model = model.replace(/^models\//, '');
    return { provider, model };
  }
  function estimate(model, stats) {
    model = splitModel(model).model;
    const rate = Object.hasOwn(rates, model) ? rates[model] : Object.hasOwn(extraRates, model) ? extraRates[model] : null;
    if (!rate) return null;
    const inputTokens = Math.max(0, Number(stats.input_tokens) || 0);
    const cachedTokens = Math.min(inputTokens, Math.max(0, Number(stats.cached_input_tokens) || 0));
    const input = (inputTokens - cachedTokens) * rate.input / 1e6;
    const cached = cachedTokens * rate.cached / 1e6;
    const output = Math.max(0, Number(stats.output_tokens) || 0) * rate.output / 1e6;
    return { input, cached, output, total: input + cached + output, rate };
  }
  function estimateModels(models) {
    const result = { input: 0, cached: 0, output: 0, total: 0, pricedTokens: 0, unpricedTokens: 0 };
    for (const [model, stats] of models) {
      const tokens = (stats.input_tokens || 0) + (stats.output_tokens || 0);
      const cost = estimate(model, stats);
      if (cost) {
        for (const key of ['input', 'cached', 'output', 'total']) result[key] += cost[key];
        result.pricedTokens += tokens;
      } else result.unpricedTokens += tokens;
    }
    return result;
  }
  const api = Object.freeze({ rates, setExtraRates, getExtraRates, normalizeProvider, splitModel, estimate, estimateModels,
    checkedAt: '2026-11-18', geminiCheckedAt: '2026-11-16', currency: 'USD', tier: 'Standard',
    source: 'https://developers.openai.com/api/docs/pricing', geminiSource: 'https://ai.google.dev/gemini-api/docs/pricing',
    geminiNote: 'Gemini 4 Carbon / Argon 按截至 2026-11-30 的优惠单价估算；2026-12-01 起官方输入、缓存读取和输出单价翻倍，届时需更新。' });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.UsagePricing = api;
})(typeof window !== 'undefined' ? window : globalThis);
