'use strict';
const fs = require('node:fs');
const path = require('node:path');
const UsagePricing = require('./pricing.js');
const ClaudePricing = require('./claude-pricing.js');

const LITELLM_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/models';

const EXCLUDED_SUFFIX_RE = /(?:-(?:batch|flex|priority|realtime|audio|transcribe|tts|image|search|deep-research))$/i;
const OPENAI_MODEL_RE = /^(?:gpt-[\d.]+(?:-[a-z0-9.]+)*|o\d+(?:-[a-z0-9.]+)*|codex-[a-z0-9.-]+)$/;
const GEMINI_MODEL_RE = /^gemini-[\d.]+-(?:pro|flash|flash-lite|carbon|argon|neon|hydrogen)(?:-[a-z0-9.-]+)*$/;
const CLAUDE_MODEL_RE = /^claude-(?:opus|sonnet|haiku|fable|mythos)-[\d-]+$/;

function roundRate(value) {
  return Math.round(value * 1e6) / 1e6;
}

function validTokenCost(value) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function normalizeCandidate(rawId, providerHint = '') {
  const id = String(rawId ?? '').trim();
  if (!id || id === 'sample_spec' || EXCLUDED_SUFFIX_RE.test(id)) return null;
  const provider = String(providerHint ?? '').toLowerCase();

  // Official Claude IDs (strip anthropic/ prefix and YYYYMMDD date suffix)
  if (!provider || provider === 'anthropic') {
    const claudeId = id.replace(/^anthropic\//, '').replace(/-\d{8}$/, '');
    if (CLAUDE_MODEL_RE.test(claudeId)) return { target: 'claude', model: claudeId };
  }

  // Official OpenAI IDs
  if (!provider || provider === 'openai') {
    const openaiId = id.replace(/^openai\//, '');
    if (OPENAI_MODEL_RE.test(openaiId)) return { target: 'codex', model: openaiId };
  }

  // Official Google Gemini IDs
  if (!provider || ['gemini', 'google', 'vertex_ai', 'vertex_ai-language-models'].includes(provider)) {
    const geminiId = id.replace(/^(?:gemini|google|vertex_ai|models)\//, '').replace(/^models\//, '');
    if (GEMINI_MODEL_RE.test(geminiId)) return { target: 'codex', model: geminiId };
  }

  return null;
}

function extractRatesFromLiteLLM(payload, existingCodex = UsagePricing.rates, existingClaude = ClaudePricing.rates) {
  const codex = {};
  const claude = {};
  if (!payload || typeof payload !== 'object') return { codex, claude };

  for (const [rawId, entry] of Object.entries(payload)) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.mode && !['chat', 'responses'].includes(entry.mode)) continue;
    const candidate = normalizeCandidate(rawId, entry.litellm_provider);
    if (!candidate) continue;

    const inputCost = validTokenCost(entry.input_cost_per_token);
    const outputCost = validTokenCost(entry.output_cost_per_token);
    if (inputCost === null || outputCost === null) continue;

    const input = roundRate(inputCost * 1e6);
    const output = roundRate(outputCost * 1e6);
    const cachedCost = validTokenCost(entry.cache_read_input_token_cost);
    const cached = cachedCost !== null ? roundRate(cachedCost * 1e6) : input;

    if (candidate.target === 'codex') {
      if (Object.hasOwn(existingCodex, candidate.model) || Object.hasOwn(codex, candidate.model)) continue;
      codex[candidate.model] = { input, cached, output };
    } else {
      if (Object.hasOwn(existingClaude, candidate.model) || Object.hasOwn(claude, candidate.model)) continue;
      const writeCost = validTokenCost(entry.cache_creation_input_token_cost);
      const write1hCost = validTokenCost(entry.cache_creation_input_token_cost_above_1hr);
      claude[candidate.model] = {
        input,
        cached,
        output,
        write: writeCost !== null ? roundRate(writeCost * 1e6) : roundRate(input * 1.25),
        write1h: write1hCost !== null ? roundRate(write1hCost * 1e6) : roundRate(input * 2),
      };
    }
  }
  return { codex, claude };
}

function extractRatesFromOpenRouter(payload, existingCodex = UsagePricing.rates, existingClaude = ClaudePricing.rates) {
  const codex = {};
  const claude = {};
  const list = Array.isArray(payload?.data) ? payload.data : [];
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !item.pricing) continue;
    const slash = item.id.indexOf('/');
    const provider = slash > 0 ? item.id.slice(0, slash) : '';
    const rawModel = slash > 0 ? item.id.slice(slash + 1) : item.id;
    const candidate = normalizeCandidate(rawModel, provider);
    if (!candidate) continue;

    const inputCost = validTokenCost(item.pricing.prompt);
    const outputCost = validTokenCost(item.pricing.completion);
    if (inputCost === null || outputCost === null) continue;

    const input = roundRate(inputCost * 1e6);
    const output = roundRate(outputCost * 1e6);
    const cachedCost = validTokenCost(item.pricing.input_cache_read);
    const cached = cachedCost !== null ? roundRate(cachedCost * 1e6) : input;

    if (candidate.target === 'codex') {
      if (Object.hasOwn(existingCodex, candidate.model) || Object.hasOwn(codex, candidate.model)) continue;
      codex[candidate.model] = { input, cached, output };
    } else {
      if (Object.hasOwn(existingClaude, candidate.model) || Object.hasOwn(claude, candidate.model)) continue;
      const writeCost = validTokenCost(item.pricing.input_cache_write);
      claude[candidate.model] = {
        input,
        cached,
        output,
        write: writeCost !== null ? roundRate(writeCost * 1e6) : roundRate(input * 1.25),
        write1h: roundRate(input * 2),
      };
    }
  }
  return { codex, claude };
}

function readCustomRates(filePath) {
  const empty = { version: 1, updatedAt: null, source: null, codex: {}, claude: {} };
  if (!filePath) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (parsed?.version !== 1) return empty;
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      source: typeof parsed.source === 'string' ? parsed.source : null,
      codex: UsagePricing.setExtraRates(parsed.codex),
      claude: ClaudePricing.setExtraRates(parsed.claude),
    };
  } catch (error) {
    if (error.code === 'ENOENT') return empty;
    return empty;
  }
}

function writeCustomRates(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const content = JSON.stringify(payload, null, 2) + '\n';
  fs.writeFileSync(`${filePath}.tmp`, content, 'utf8');
  fs.renameSync(`${filePath}.tmp`, filePath);
}

async function fetchJson(url, fetchImpl = globalThis.fetch, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUpstreamRates({ fetchImpl = globalThis.fetch, existingCodex = UsagePricing.rates, existingClaude = ClaudePricing.rates } = {}) {
  const errors = [];
  for (const [source, extract] of [[LITELLM_URL, extractRatesFromLiteLLM], [OPENROUTER_URL, extractRatesFromOpenRouter]]) {
    try {
      const payload = await fetchJson(source, fetchImpl);
      return { source, ...extract(payload, existingCodex, existingClaude) };
    } catch (error) {
      errors.push(`${source}: ${error.message}`);
    }
  }
  throw new Error(`Failed to fetch upstream model rates (${errors.join('; ')})`);
}

async function syncCustomRates({ filePath, fetchImpl = globalThis.fetch } = {}) {
  const previous = readCustomRates(filePath);
  const fetched = await fetchUpstreamRates({ fetchImpl });
  const updatedAt = new Date().toISOString();
  const codex = UsagePricing.setExtraRates(fetched.codex);
  const claude = ClaudePricing.setExtraRates(fetched.claude);
  const payload = { version: 1, updatedAt, source: fetched.source, codex, claude };
  if (filePath) writeCustomRates(filePath, payload);
  const prevKeys = new Set([...Object.keys(previous.codex), ...Object.keys(previous.claude)]);
  const addedCount = [...Object.keys(codex), ...Object.keys(claude)].filter(k => !prevKeys.has(k)).length;
  return {
    ...payload,
    addedCount,
    totalExtraCount: Object.keys(codex).length + Object.keys(claude).length,
  };
}

function parseCuratedKeys(sourceText) {
  const withoutSynced = sourceText.replace(/\/\/ BEGIN SYNCED RATES[\s\S]*?\/\/ END SYNCED RATES/g, '');
  const keys = {};
  for (const [, name] of withoutSynced.matchAll(/\['([^']+)'\s*,/g)) keys[name] = true;
  return keys;
}

function replaceSyncedBlock(sourceText, entries) {
  const blockPattern = /([ \t]*)\/\/ BEGIN SYNCED RATES[\s\S]*?\/\/ END SYNCED RATES/;
  const match = sourceText.match(blockPattern);
  if (!match) throw new Error('Missing SYNCED RATES markers');
  const indent = match[1];
  const lines = entries.map(([model, rate]) => `${indent}['${model}', ${rate.input}, ${rate.cached}, ${rate.output}],`);
  const body = lines.length
    ? `${indent}// BEGIN SYNCED RATES\n${lines.join('\n')}\n${indent}// END SYNCED RATES`
    : `${indent}// BEGIN SYNCED RATES\n${indent}// END SYNCED RATES`;
  return sourceText.replace(blockPattern, body);
}

async function updateRepoPricingFiles({ rootDir = __dirname, fetchImpl = globalThis.fetch } = {}) {
  const pricingPath = path.join(rootDir, 'pricing.js');
  const claudePricingPath = path.join(rootDir, 'claude-pricing.js');
  const pricingText = fs.readFileSync(pricingPath, 'utf8');
  const claudeText = fs.readFileSync(claudePricingPath, 'utf8');
  const curatedCodex = parseCuratedKeys(pricingText);
  const curatedClaude = parseCuratedKeys(claudeText);
  const fetched = await fetchUpstreamRates({ fetchImpl, existingCodex: curatedCodex, existingClaude: curatedClaude });

  const codexEntries = Object.entries(fetched.codex).sort((a, b) => a[0].localeCompare(b[0]));
  const claudeEntries = Object.entries(fetched.claude).sort((a, b) => a[0].localeCompare(b[0]));
  const nextPricing = replaceSyncedBlock(pricingText, codexEntries);
  const nextClaude = replaceSyncedBlock(claudeText, claudeEntries);
  const changed = nextPricing !== pricingText || nextClaude !== claudeText;

  if (nextPricing !== pricingText) fs.writeFileSync(pricingPath, nextPricing, 'utf8');
  if (nextClaude !== claudeText) fs.writeFileSync(claudePricingPath, nextClaude, 'utf8');
  return { source: fetched.source, changed, codexCount: codexEntries.length, claudeCount: claudeEntries.length };
}

if (require.main === module) {
  const updateRepo = process.argv.includes('--update-repo');
  if (updateRepo) {
    updateRepoPricingFiles().then(result => {
      console.log(JSON.stringify(result));
    }).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  } else {
    syncCustomRates({ filePath: path.join(__dirname, 'data', 'custom-rates.json') }).then(result => {
      console.log(JSON.stringify({ updatedAt: result.updatedAt, source: result.source, totalExtraCount: result.totalExtraCount }));
    }).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}

module.exports = {
  LITELLM_URL,
  OPENROUTER_URL,
  normalizeCandidate,
  extractRatesFromLiteLLM,
  extractRatesFromOpenRouter,
  readCustomRates,
  writeCustomRates,
  syncCustomRates,
  updateRepoPricingFiles,
};
