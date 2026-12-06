(function (scope) {
  'use strict';
  const UsagePricing = typeof require === 'function' ? require('./pricing.js') : scope.UsagePricing;
  const ClaudePricing = typeof require === 'function' ? require('./claude-pricing.js') : scope.ClaudePricing;

  const GEMINI_EFFORT_RE = /^(gemini-[\d.]+-(?:carbon|argon|neon|hydrogen|pro|flash(?:-lite)?))(?:-tiered)?(?:[-:](?:minimal|low|medium|high|xhigh))?$/;
  // Antigravity appends thinking/effort variants to Claude IDs as well, e.g. claude-opus-5-5-high.
  const CLAUDE_VARIANT_RE = /^(claude-(?:sonnet|opus|haiku|fable|mythos)-\d+(?:-\d+)*)(?:[-:](?:thinking|minimal|low|medium|high|xhigh|max))+$/;

  function normalizeModel(model) {
    const base = UsagePricing.splitModel(model).model.replace(/^models\//, '');
    const gemini = base.match(GEMINI_EFFORT_RE);
    if (gemini) return gemini[1];
    const claude = base.match(CLAUDE_VARIANT_RE);
    if (claude) return claude[1];
    return base;
  }

  function estimate(model, stats) {
    const normalized = normalizeModel(model);
    if (normalized.includes('/')) return null;
    const geminiCost = UsagePricing.estimate(normalized, stats);
    if (geminiCost) return geminiCost;
    if (ClaudePricing) {
      const claudeCost = ClaudePricing.estimate(normalized, stats);
      if (claudeCost) return claudeCost;
    }
    return null;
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

  const api = Object.freeze({
    normalizeModel,
    estimate,
    estimateModels,
    checkedAt: UsagePricing.geminiCheckedAt,
    currency: UsagePricing.currency,
    tier: UsagePricing.tier,
    source: UsagePricing.geminiSource,
    geminiNote: UsagePricing.geminiNote,
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.AntigravityPricing = api;
})(typeof window !== 'undefined' ? window : globalThis);
