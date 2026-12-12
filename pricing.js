(function (scope) {
  'use strict';
  // Official Standard text-token rates, USD per million tokens.
  // GPT-6.2 checked 2026-11-18; other OpenAI rates checked 2026-10-26; Gemini 4 checked 2026-12-05.
  // Carbon and Argon use post-2026-12-01 Standard rates (Argon is deprecated and routes to Carbon).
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
    ['gemini-4-carbon', 4, 0.2, 20],
    ['gemini-4-argon', 4, 0.2, 20],
    ['gemini-4-neon', 3, 0.15, 15],
    ['gemini-4-hydrogen', 1.5, 0.075, 7.5],
    // BEGIN SYNCED RATES
    ['gemini-2.0-flash', 0.15, 0.0375, 0.6],
    ['gemini-2.0-flash-lite', 0.075, 0.01875, 0.3],
    ['gemini-2.5-flash', 0.3, 0.03, 2.5],
    ['gemini-2.5-flash-lite', 0.1, 0.01, 0.4],
    ['gemini-2.5-flash-lite-preview-09-2025', 0.1, 0.01, 0.4],
    ['gemini-2.5-flash-preview-09-2025', 0.3, 0.03, 2.5],
    ['gemini-2.5-pro', 1.25, 0.125, 10],
    ['gemini-3-flash-preview', 0.5, 0.05, 3],
    ['gemini-3-pro-preview', 2, 0.2, 12],
    ['gemini-3.1-flash-lite', 0.25, 0.025, 1.5],
    ['gemini-3.1-flash-lite-preview', 0.25, 0.025, 1.5],
    ['gemini-3.1-pro-preview', 2, 0.2, 12],
    ['gemini-3.1-pro-preview-customtools', 2, 0.2, 12],
    ['gemini-3.5-flash', 1.5, 0.15, 9],
    ['gemini-3.5-flash-lite', 0.3, 0.03, 2.5],
    ['gemini-3.6-flash', 0.75, 0.075, 3.75],
    ['gemini-3.7-flash', 0.75, 0.075, 3.75],
    ['gemini-3.8-flash', 0.75, 0.075, 3.75],
    ['gemini-3.8-flash-cyber', 1.5, 0.15, 7.5],
    ['gemini-4-argon-cyber-permissive', 4, 0.2, 20],
    ['gemini-4-carbon-cyber-permissive', 4, 0.2, 20],
    ['gemini-4-neon-cyber-permissive', 3, 0.15, 15],
    ['gpt-3.5-turbo', 0.5, 0.5, 1.5],
    ['gpt-3.5-turbo-0125', 0.5, 0.5, 1.5],
    ['gpt-3.5-turbo-1106', 1, 1, 2],
    ['gpt-3.5-turbo-16k', 3, 3, 4],
    ['gpt-4', 30, 30, 60],
    ['gpt-4-0613', 30, 30, 60],
    ['gpt-4-1106-preview', 10, 10, 30],
    ['gpt-4-turbo', 10, 10, 30],
    ['gpt-4-turbo-2024-04-09', 10, 10, 30],
    ['gpt-4.1', 2, 0.5, 8],
    ['gpt-4.1-2025-04-14', 2, 0.5, 8],
    ['gpt-4.1-mini', 0.4, 0.1, 1.6],
    ['gpt-4.1-mini-2025-04-14', 0.4, 0.1, 1.6],
    ['gpt-4.1-nano', 0.1, 0.025, 0.4],
    ['gpt-4.1-nano-2025-04-14', 0.1, 0.025, 0.4],
    ['gpt-5', 1.25, 0.125, 10],
    ['gpt-5-2025-08-07', 1.25, 0.125, 10],
    ['gpt-5-chat', 1.25, 0.125, 10],
    ['gpt-5-chat-latest', 1.25, 0.125, 10],
    ['gpt-5-codex', 1.25, 0.125, 10],
    ['gpt-5-mini', 0.25, 0.025, 2],
    ['gpt-5-mini-2025-08-07', 0.25, 0.025, 2],
    ['gpt-5-nano', 0.05, 0.005, 0.4],
    ['gpt-5-nano-2025-08-07', 0.05, 0.005, 0.4],
    ['gpt-5-pro', 15, 15, 120],
    ['gpt-5-pro-2025-10-06', 15, 15, 120],
    ['gpt-5-search-api', 1.25, 0.125, 10],
    ['gpt-5-search-api-2025-10-14', 1.25, 0.125, 10],
    ['gpt-5.1', 1.25, 0.125, 10],
    ['gpt-5.1-2025-11-13', 1.25, 0.125, 10],
    ['gpt-5.1-chat-latest', 1.25, 0.125, 10],
    ['gpt-5.1-codex', 1.25, 0.125, 10],
    ['gpt-5.1-codex-max', 1.25, 0.125, 10],
    ['gpt-5.1-codex-mini', 0.25, 0.025, 2],
    ['gpt-5.2', 1.75, 0.175, 14],
    ['gpt-5.2-2025-12-11', 1.75, 0.175, 14],
    ['gpt-5.2-chat-latest', 1.75, 0.175, 14],
    ['gpt-5.2-codex', 1.75, 0.175, 14],
    ['gpt-5.2-pro', 21, 21, 168],
    ['gpt-5.2-pro-2025-12-11', 21, 21, 168],
    ['gpt-5.3-chat-latest', 1.75, 0.175, 14],
    ['gpt-5.4', 2.5, 0.25, 15],
    ['gpt-5.4-2026-03-05', 2.5, 0.25, 15],
    ['gpt-5.4-mini', 0.75, 0.075, 4.5],
    ['gpt-5.4-mini-2026-03-17', 0.75, 0.075, 4.5],
    ['gpt-5.4-nano', 0.2, 0.02, 1.25],
    ['gpt-5.4-nano-2026-03-17', 0.2, 0.02, 1.25],
    ['gpt-5.4-pro', 30, 30, 180],
    ['gpt-5.4-pro-2026-03-05', 30, 30, 180],
    ['gpt-5.5', 5, 0.5, 30],
    ['gpt-5.5-2026-04-23', 5, 0.5, 30],
    ['gpt-5.5-cyber', 12.5, 1.25, 75],
    ['gpt-5.5-cyber-preview', 12.5, 1.25, 75],
    ['gpt-5.5-pro', 30, 30, 180],
    ['gpt-5.5-pro-2026-04-23', 30, 30, 180],
    ['gpt-5.6', 5, 0.5, 30],
    ['gpt-5.6-cyber', 12.5, 1.25, 75],
    ['gpt-6-astra-healthcare', 10, 1, 50],
    ['gpt-6-astra-law', 10, 1, 50],
    ['gpt-6-cyber', 20, 2, 100],
    ['gpt-6-rosalind', 10, 1, 50],
    ['gpt-6.1-sol-healthcare', 2, 0.1, 10],
    ['gpt-6.1-terra', 1, 0.05, 5],
    ['gpt-6.2-astra-healthcare', 8, 0.4, 40],
    ['gpt-6.2-astra-law', 8, 0.4, 40],
    ['gpt-6.2-sol-healthcare', 2, 0.1, 10],
    ['gpt-6.3-astra', 8, 0.4, 40],
    ['o1', 15, 7.5, 60],
    ['o1-2024-12-17', 15, 7.5, 60],
    ['o1-pro', 150, 150, 600],
    ['o1-pro-2025-03-19', 150, 150, 600],
    ['o3', 2, 0.5, 8],
    ['o3-2025-04-16', 2, 0.5, 8],
    ['o3-deep-research-2025-06-26', 10, 2.5, 40],
    ['o3-mini', 1.1, 0.55, 4.4],
    ['o3-mini-2025-01-31', 1.1, 0.55, 4.4],
    ['o3-pro', 20, 20, 80],
    ['o3-pro-2025-06-10', 20, 20, 80],
    ['o4-mini', 1.1, 0.275, 4.4],
    ['o4-mini-2025-04-16', 1.1, 0.275, 4.4],
    ['o4-mini-deep-research-2025-06-26', 2, 0.5, 8],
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
    checkedAt: '2026-11-18', geminiCheckedAt: '2026-12-05', currency: 'USD', tier: 'Standard',
    source: 'https://developers.openai.com/api/docs/pricing', geminiSource: 'https://ai.google.dev/gemini-api/docs/pricing',
    geminiNote: 'Gemini 4 Carbon / Argon 已按 2026-12-01 起生效的官方标准单价估算（$4/$0.20/$20，Argon 已弃用并路由至 Carbon）；Gemini 4 Neon（$3/$0.15/$15）与 Hydrogen（$1.50/$0.075/$7.50）均按官方标准单价估算。' });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.UsagePricing = api;
})(typeof window !== 'undefined' ? window : globalThis);
