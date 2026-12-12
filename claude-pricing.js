(function (scope) {
  'use strict';
  // Global Standard rates, USD / million tokens, checked 2026-11-03.
  // https://platform.claude.com/docs/en/about-claude/pricing
  const rates = Object.freeze(Object.fromEntries([
    ['claude-fable-5-2', 8, 0.2, 40], ['claude-mythos-5-2', 8, 0.2, 40],
    ['claude-fable-5-1', 10, 0.25, 50], ['claude-mythos-5-1', 10, 0.25, 50],
    ['claude-opus-5-5', 4, 0.2, 20], ['claude-sonnet-5-5', 2, 0.1, 10],
    ['claude-fable-5', 10, 1, 50], ['claude-mythos-5', 10, 1, 50],
    ['claude-opus-5', 5, 0.5, 25], ['claude-sonnet-5', 2, 0.2, 10],
    ...['4-8', '4-7', '4-6', '4-5'].map(version => [`claude-opus-${version}`, 5, 0.5, 25]),
    ['claude-opus-4-1', 15, 1.5, 75], ['claude-opus-4', 15, 1.5, 75],
    ...['4-6', '4-5', '4'].map(version => [`claude-sonnet-${version}`, 3, 0.3, 15]),
    ['claude-haiku-4-5', 1, 0.1, 5], ['claude-3-5-haiku', 0.8, 0.08, 4],
    // BEGIN SYNCED RATES
    ['claude-haiku-5-5', 0.1, 0.01, 0.5],
    ['claude-opus-4-5', 5, 0.5, 25],
    ['claude-opus-4-6', 5, 0.5, 25],
    ['claude-opus-4-7', 5, 0.5, 25],
    ['claude-opus-4-8', 5, 0.5, 25],
    ['claude-sonnet-4-5', 3, 0.3, 15],
    ['claude-sonnet-4-6', 3, 0.3, 15],
    // END SYNCED RATES
  ].map(([model, input, cached, output]) => [model, Object.freeze({ input, cached, output, write: input * 1.25, write1h: input * 2 })])));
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
        const write = validRate(rate.write) ? rate.write : rate.input * 1.25;
        const write1h = validRate(rate.write1h) ? rate.write1h : rate.input * 2;
        clean[model] = Object.freeze({ input: rate.input, cached, output: rate.output, write, write1h });
      }
    }
    extraRates = Object.freeze(clean);
    return extraRates;
  }
  function getExtraRates() { return extraRates; }
  function estimate(model, stats) {
    // Accept official date-suffixed IDs only; never guess prices for relay aliases.
    const base = String(model).replace(/-\d{8}$/, '');
    const rate = Object.hasOwn(rates, base) ? rates[base] : Object.hasOwn(extraRates, base) ? extraRates[base] : null;
    if (!rate) return null;
    const inputTokens = Math.max(0, Number(stats.input_tokens) || 0);
    const cachedTokens = Math.min(inputTokens, Math.max(0, Number(stats.cached_input_tokens) || 0));
    const writeTokens = Math.min(inputTokens - cachedTokens, Math.max(0, Number(stats.cache_write_input_tokens) || 0));
    const hourTokens = Math.min(writeTokens, Math.max(0, Number(stats.cache_write_1h_input_tokens) || 0));
    const input = (inputTokens - cachedTokens - writeTokens) * rate.input / 1e6;
    const cached = cachedTokens * rate.cached / 1e6;
    const write = ((writeTokens - hourTokens) * rate.write + hourTokens * rate.write1h) / 1e6;
    const output = Math.max(0, Number(stats.output_tokens) || 0) * rate.output / 1e6;
    return { input, cached, write, output, total: input + cached + write + output, rate };
  }
  function estimateModels(models) {
    const result = { input: 0, cached: 0, write: 0, output: 0, total: 0, pricedTokens: 0, unpricedTokens: 0 };
    for (const [model, stats] of models) {
      const tokens = (stats.input_tokens || 0) + (stats.output_tokens || 0), cost = estimate(model, stats);
      if (cost) {
        for (const key of ['input', 'cached', 'write', 'output', 'total']) result[key] += cost[key];
        result.pricedTokens += tokens;
      } else result.unpricedTokens += tokens;
    }
    return result;
  }
  const api = Object.freeze({ rates, setExtraRates, getExtraRates, estimate, estimateModels, checkedAt: '2026-11-03', currency: 'USD', tier: 'Standard', source: 'https://platform.claude.com/docs/en/about-claude/pricing' });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.ClaudePricing = api;
})(typeof window !== 'undefined' ? window : globalThis);
