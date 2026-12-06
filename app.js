'use strict';
const $ = id => document.getElementById(id);
const provider = location.pathname === '/claude' ? 'claude' : location.pathname === '/antigravity' ? 'antigravity' : 'codex';
const isClaude = provider === 'claude';
const isAntigravity = provider === 'antigravity';
const isCodex = provider === 'codex';
const fields = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'cache_write_1h_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
const empty = () => Object.fromEntries(fields.map(key => [key, 0]));
const sum = (target, value) => { for (const key of fields) target[key] += value[key] || 0; return target; };
const total = value => value.input_tokens + value.output_tokens;
const ordinary = value => Math.max(0, value.input_tokens - value.cached_input_tokens - (isClaude ? value.cache_write_input_tokens || 0 : 0));
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const short = value => value >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : value >= 1e6 ? `${(value / 1e6).toFixed(2)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : String(Math.round(value));

const I18N = {
  en: {
    label: 'English',
    locale: 'en-US',
    htmlLang: 'en',
    langAria: 'Language',
    langTitle: 'Language',
    themeAuto: 'Auto',
    themeLight: 'Light',
    themeDark: 'Dark',
    themeTitle: mode => `Theme: ${mode} (click to switch)`,
    unknownModel: 'Unknown model',
    taskWord: 'Task',
    subagentWord: 'Subagent',
    claudeSessionWord: 'Claude session',
    antigravitySessionWord: 'Antigravity session',
    antigravityNote: 'Gemini 4 Carbon / Argon use standard post-2026-12-01 rates ($4/$0.20/$20); Neon ($3/$0.15/$15) and Hydrogen ($1.50/$0.075/$7.50) use official standard rates. Claude models (including effort suffixes such as -high) use Anthropic official rates.',
    clickToFilter: 'Click bar to filter this period',
    appTitle: 'Token Pulse',
    navLabel: 'Switch provider view',
    loading: 'Loading…',
    pause: 'Pause',
    resume: 'Resume',
    paused: 'Paused',
    pausedPrefix: 'Paused · ',
    resuming: 'Resuming…',
    disconnected: 'Disconnected',
    stopped: 'Server stopped',
    stopFailed: 'Failed to stop server',
    readFailed: 'Failed to load',
    loadError: msg => `Unable to load Token Pulse data (${msg}). Make sure the local server is running and click Refresh.`,
    refresh: 'Refresh',
    exportCsv: 'Export CSV',
    quotaAria: 'Claude Subscription Quota',
    quotaTitle: 'Subscription Quota',
    fiveHour: '5-Hour',
    sevenDay: '7-Day',
    fiveHourWindow: '5-Hour Window',
    sevenDayAll: '7-Day · All Models',
    coworkSevenDay: 'Cowork 7-Day',
    quotaSharedNote: 'Shared across Claude Code, Cowork, etc. (desktop cache)',
    quotaNotEnough: 'Not enough cached quota samples to plot',
    quotaChartAria: '7-Day Quota Trend',
    quotaUpdated: time => `Updated ${time}`,
    quotaSourceSuffix: src => `; Quota: ${src}`,
    emptyClaudeTitle: 'No Claude Token Logs Found',
    emptyClaudeDesc: 'Token details come only from local Claude Code session logs (<code>~/.claude/projects</code>). Cowork and web chats run in the cloud without local logs, so only the subscription quota above is shown.',
    emptyAntigravityTitle: 'No Antigravity Token Logs Found',
    emptyAntigravityDesc: 'Token details come from local Antigravity session logs (<code>~/.gemini/antigravity/brain</code>). Make sure local conversations exist and click Refresh.',
    rangeAria: 'Date range',
    rangeToday: 'Today',
    rangeWeek: 'Last 7 Days',
    rangeMonth: 'This Month',
    rangeAll: 'All',
    supplierLabel: 'Provider',
    allProviders: 'All Providers',
    unlabeled: 'Unlabeled',
    fromAria: 'Start date',
    toAria: 'End date',
    historyModeAria: 'Jump period',
    unitDay: 'Day',
    unitWeek: 'Week',
    unitMonth: 'Month',
    prevPeriodAria: 'Previous period',
    periodAria: 'Select period',
    nextPeriodAria: 'Next period',
    cardsAria: 'Usage summary',
    totalTokens: 'Total Tokens',
    heroCostTitle: 'Estimated using official API rates',
    input: 'Input',
    cacheRead: 'Cache Read',
    cacheWrite: 'Cache Write',
    output: 'Output',
    trendTitle: 'Trend',
    trendAria: 'Token Trend',
    trendModeAria: 'Aggregation',
    byDay: 'Daily',
    byWeek: 'Weekly',
    byMonth: 'Monthly',
    exportSummary: 'Export Summary',
    periodBreakdown: 'Period Breakdown',
    colPeriod: 'Period',
    colDelta: 'Change',
    tasksTitle: 'Tasks',
    searchPlaceholder: 'Search tasks, models, folders',
    searchAria: 'Search tasks',
    sortAria: 'Sort by',
    sortTokens: 'By Usage',
    sortRecent: 'By Recency',
    colTask: 'Task',
    colCost: 'Cost',
    colModel: 'Model',
    colLatest: 'Latest',
    modelsTitle: 'Models & Cost',
    syncRates: 'Sync Rates',
    syncRatesTitle: 'Fetch newly released official model rates from public registry',
    syncingRates: 'Syncing…',
    ratesSyncedAdded: (added, total) => `Synced +${added} new (${total} extra)`,
    ratesSyncedCount: (total, time) => total ? `${total} extra rates · ${time}` : `Up to date · ${time}`,
    ratesSyncFailed: msg => `Rate sync failed: ${msg}`,
    stopServer: 'Stop Server',
    parentTaskFallback: id => `Parent task ${id}`,
    expandAria: 'Expand child sessions',
    mainSession: 'Main session',
    savedTag: 'Saved',
    retainedTitle: 'Sessions without detailed logs',
    retainedMeta: n => `${n} ${n === 1 ? 'session' : 'sessions'} · all-time total, excluded from stats above`,
    noRecordsRange: 'No records in this range',
    taskCount: (tasks, sessions) => `${tasks} ${tasks === 1 ? 'task' : 'tasks'} · ${sessions} ${sessions === 1 ? 'session' : 'sessions'}`,
    cacheHit: pct => `Hit ${pct}%`,
    unpriced: 'Unpriced',
    unpricedTokensNote: tok => `${tok} unpriced`,
    logsPrefix: srcs => `Logs: ${srcs}`,
    coverage: (files, saved) => `${files} log ${files === 1 ? 'file' : 'files'}${saved ? ` · ${saved} from local snapshots` : ''} · UTC+8`,
    warnResets: n => `${n} counter ${n === 1 ? 'reset' : 'resets'} segmented`,
    warnMalformed: n => `Skipped ${n} malformed ${n === 1 ? 'entry' : 'entries'}`,
    warnErrors: n => `${n} read ${n === 1 ? 'error' : 'errors'}; results may be incomplete`,
    noRate: 'No rate',
    rateTooltip: 'Input / Cache Read / Output',
    writeRate: r => ` · Write $${r}`,
    modelTotal: 'Total',
    noModelUsage: 'No model usage',
    totalAmount: amt => `Total ${amt}`,
    noUsage: 'No usage',
    tokensUnpriced: tok => `${tok} tokens unpriced`,
    allPriced: 'All priced',
    ratesChecked: d => `Rates checked ${d}`,
    noPrior: 'No prior data',
    compareRange: (a, b, c, d) => `${a} – ${b} vs ${c} – ${d}`,
    priorTitle: val => `Prior ${val}`,
    earliestRecord: d => `· Earliest ${d}`,
    notStarted: 'Not started',
    partialTag: ' (partial)',
    noHistoryRecords: 'No records',
    noTrendData: 'No data',
    statDailyAvg: 'Daily Avg',
    statDays: n => `${n} ${n === 1 ? 'day' : 'days'}`,
    statActiveDays: 'Active Days',
    statOfDays: n => `of ${n} ${n === 1 ? 'day' : 'days'}`,
    statPeakDay: 'Peak Day',
    statTopTask: 'Top Task',
    viewPeriodAria: label => `View ${label}`,
    tooltipTotal: 'Total',
    anthropicRates: 'Anthropic Official Rates',
    geminiRates: 'Gemini Official Rates',
    openaiRates: 'OpenAI Official Rates',
    pricingPrefix: 'Estimated using ',
    pricingAnd: ' and ',
    pricingParenOpen: ' (',
    pricingSuffix: '), in USD per million tokens, excluding relay multipliers; for reference only. ',
    geminiNote: 'Gemini 4 Carbon / Argon use standard post-2026-12-01 rates ($4/$0.20/$20; Argon is deprecated and routes to Carbon). Gemini 4 Neon ($3/$0.15/$15) and Hydrogen ($1.50/$0.075/$7.50) use official standard rates.',
    csvTaskHeaders: isClaude => ['Parent Task', 'Session', 'Session ID', 'Session Type', 'Model', 'Start Date', 'End Date', 'Total Tokens', 'Total Input', 'Uncached Input', 'Cache Read', 'Cache Write (Input Sub-item)', 'Output (incl. Reasoning)', 'Reasoning (Output Sub-item)', 'Usage Reports', 'Scope', 'Estimated Cost (USD)', 'Unpriced Tokens', 'Pricing Status', isClaude ? '1h Cache Write (Write Sub-item)' : 'Provider'],
    csvChildSession: 'Child session',
    csvNoReports: 'No usage reports',
    csvPartialPriced: 'Partially priced',
    csvPriced: 'Priced',
    csvSelectedRange: 'Selected date range',
    csvRetainedType: 'Cumulative summary',
    csvRetainedScope: 'All-time cumulative; excluded from date stats; may include inherited forks',
    csvRetainedStatus: 'Missing usage details; cannot estimate',
    csvSummaryHeaders: isClaude => ['Period', 'Start', 'End', 'Total Tokens', 'Uncached Input', 'Cache Read', ...(isClaude ? ['Cache Write', '1h Cache Write (Write Sub-item)'] : []), 'Output (incl. Reasoning)', 'Reasoning (Output Sub-item)', 'Status', ...(isClaude ? [] : ['Provider'])],
    csvStatusNotStarted: 'Not started',
    csvStatusOngoing: 'In progress',
    csvStatusRecorded: 'Recorded locally',
    csvAllSuppliers: 'All',
  },
  'zh-CN': {
    label: '简体中文',
    locale: 'zh-CN',
    htmlLang: 'zh-CN',
    langAria: '界面语言',
    langTitle: '界面语言',
    themeAuto: '自动',
    themeLight: '浅色',
    themeDark: '深色',
    themeTitle: mode => `主题：${mode}（点击切换）`,
    unknownModel: '未知模型',
    taskWord: '任务',
    subagentWord: '子代理',
    claudeSessionWord: 'Claude 会话',
    antigravitySessionWord: 'Antigravity 会话',
    antigravityNote: 'Gemini 4 Carbon / Argon 按 2026-12-01 起生效的官方标准单价估算（$4/$0.20/$20）；Neon（$3/$0.15/$15）与 Hydrogen（$1.50/$0.075/$7.50）按官方标准单价估算。Claude 模型（含 -high 等档位后缀）按 Anthropic 官方单价估算。',
    clickToFilter: '点击柱条筛选该周期',
    appTitle: 'Token Pulse',
    navLabel: '切换统计页面',
    loading: '加载中…',
    pause: '暂停',
    resume: '继续',
    paused: '已暂停',
    pausedPrefix: '已暂停 · ',
    resuming: '恢复中…',
    disconnected: '连接中断',
    stopped: '服务已停止',
    stopFailed: '停止失败',
    readFailed: '读取失败',
    loadError: msg => `无法读取 Token Pulse 数据（${msg}）。请确认本地服务正在运行，再点击刷新。`,
    refresh: '刷新',
    exportCsv: '导出 CSV',
    quotaAria: 'Claude 订阅额度',
    quotaTitle: '订阅额度',
    fiveHour: '5 小时',
    sevenDay: '7 天',
    fiveHourWindow: '5 小时窗口',
    sevenDayAll: '7 天 · 全部模型',
    coworkSevenDay: 'Cowork 专属 7 天',
    quotaSharedNote: 'Claude Code、Cowork 等共享，来自桌面端缓存',
    quotaNotEnough: '缓存里的额度记录还不够画图',
    quotaChartAria: '近 7 天额度变化',
    quotaUpdated: time => `更新于 ${time}`,
    quotaSourceSuffix: src => `；额度：${src}`,
    emptyClaudeTitle: '没有找到 Claude 的 Token 日志',
    emptyClaudeDesc: 'Token 明细只来自本机 Claude Code 的会话日志（<code>~/.claude/projects</code>）。Cowork 和网页对话不在本地留日志，所以这里只能显示上面的额度百分比。',
    emptyAntigravityTitle: '没有找到 Antigravity 的 Token 日志',
    emptyAntigravityDesc: 'Token 明细来自本机 Antigravity 的会话日志（<code>~/.gemini/antigravity/brain</code>）。确认本地已有对话记录后点击刷新。',
    rangeAria: '时间范围',
    rangeToday: '今天',
    rangeWeek: '近 7 天',
    rangeMonth: '本月',
    rangeAll: '全部',
    supplierLabel: '供应商',
    allProviders: '全部供应商',
    unlabeled: '未标注',
    fromAria: '开始日期',
    toAria: '结束日期',
    historyModeAria: '跳转周期',
    unitDay: '日',
    unitWeek: '周',
    unitMonth: '月',
    prevPeriodAria: '上一个周期',
    periodAria: '选择周期',
    nextPeriodAria: '下一个周期',
    cardsAria: '用量汇总',
    totalTokens: '总 Token',
    heroCostTitle: '按官方 API 单价估算',
    input: '输入',
    cacheRead: '缓存读取',
    cacheWrite: '缓存写入',
    output: '输出',
    trendTitle: '趋势',
    trendAria: 'Token 趋势',
    trendModeAria: '汇总粒度',
    byDay: '按日',
    byWeek: '按周',
    byMonth: '按月',
    exportSummary: '导出汇总',
    periodBreakdown: '周期明细',
    colPeriod: '周期',
    colDelta: '环比',
    tasksTitle: '任务',
    searchPlaceholder: '搜索任务、模型、目录',
    searchAria: '搜索任务',
    sortAria: '排序',
    sortTokens: '按消耗',
    sortRecent: '按时间',
    colTask: '任务',
    colCost: '费用',
    colModel: '模型',
    colLatest: '最近',
    modelsTitle: '模型与费用',
    syncRates: '同步单价',
    syncRatesTitle: '从公开模型价格库拉取新发布模型的官方参考单价',
    syncingRates: '同步中…',
    ratesSyncedAdded: (added, total) => `已同步 +${added} 个新模型（共 ${total} 个扩展）`,
    ratesSyncedCount: (total, time) => total ? `已加载 ${total} 个扩展单价 · ${time}` : `已是最新 · ${time}`,
    ratesSyncFailed: msg => `单价同步失败：${msg}`,
    stopServer: '停止服务',
    parentTaskFallback: id => `父任务 ${id}`,
    expandAria: '展开子会话',
    mainSession: '主会话',
    savedTag: '留存',
    retainedTitle: '无详细日志的对话',
    retainedMeta: n => `${n} 个会话 · 全部时间累计，不计入上方统计`,
    noRecordsRange: '这段时间没有记录',
    taskCount: (tasks, sessions) => `${tasks} 个任务 · ${sessions} 个会话`,
    cacheHit: pct => `命中 ${pct}%`,
    unpriced: '未计价',
    unpricedTokensNote: tok => `${tok} 未计价`,
    logsPrefix: srcs => `日志：${srcs}`,
    coverage: (files, saved) => `${files} 个日志文件${saved ? ` · ${saved} 个会话来自本地留存` : ''} · 时间按 UTC+8`,
    warnResets: n => `${n} 次计数重置，已分段累计`,
    warnMalformed: n => `跳过 ${n} 条异常记录`,
    warnErrors: n => `${n} 项读取失败，结果可能不全`,
    noRate: '无单价',
    rateTooltip: '输入 / 缓存读取 / 输出',
    writeRate: r => ` · 写入 $${r}`,
    modelTotal: '合计',
    noModelUsage: '没有模型用量',
    totalAmount: amt => `合计 ${amt}`,
    noUsage: '无用量',
    tokensUnpriced: tok => `${tok} token 未计价`,
    allPriced: '全部已计价',
    ratesChecked: d => `核价 ${d}`,
    noPrior: '上期无记录',
    compareRange: (a, b, c, d) => `${a} – ${b}，对比 ${c} – ${d}`,
    priorTitle: val => `上期 ${val}`,
    earliestRecord: d => `· 最早记录 ${d}`,
    notStarted: '未开始',
    partialTag: '（部分）',
    noHistoryRecords: '暂无记录',
    noTrendData: '暂无数据',
    statDailyAvg: '日均',
    statDays: n => `${n} 天`,
    statActiveDays: '活跃天数',
    statOfDays: n => `共 ${n} 天`,
    statPeakDay: '单日峰值',
    statTopTask: '最大任务',
    viewPeriodAria: label => `查看 ${label}`,
    tooltipTotal: '总计',
    anthropicRates: 'Anthropic 官方单价',
    geminiRates: 'Gemini 官方单价',
    openaiRates: 'OpenAI 官方单价',
    pricingPrefix: '按 ',
    pricingAnd: ' 与 ',
    pricingParenOpen: ' 估算（',
    pricingSuffix: '），单价单位 USD / 百万 Token，不含中转倍率等，仅供参考。',
    geminiNote: 'Gemini 4 Carbon / Argon 已按 2026-12-01 起生效的官方标准单价估算（$4/$0.20/$20，Argon 已弃用并路由至 Carbon）；Gemini 4 Neon（$3/$0.15/$15）与 Hydrogen（$1.50/$0.075/$7.50）均按官方标准单价估算。',
    csvTaskHeaders: isClaude => ['主任务', '会话', '会话 ID', '会话类型', '模型', '统计开始', '统计结束', '总 Token', '输入合计', '普通输入', '缓存输入', '缓存写入（输入子项）', '输出（含推理）', '推理（输出子项）', '用量上报次数', '统计口径', '预估费用（USD）', '未计价 Token', '费用计价状态', isClaude ? '1 小时缓存写入（写入子项）' : '供应商'],
    csvChildSession: '子会话',
    csvNoReports: '暂无用量上报',
    csvPartialPriced: '部分计价',
    csvPriced: '已计价',
    csvSelectedRange: '所选日期范围',
    csvRetainedType: '累计摘要汇总',
    csvRetainedScope: '全部时间累计；不计入日期统计；可能含分叉继承',
    csvRetainedStatus: '缺少用量明细，无法估算',
    csvSummaryHeaders: isClaude => ['周期', '开始', '结束', '总 Token', '普通输入', '缓存输入', ...(isClaude ? ['缓存写入', '1 小时缓存写入（写入子项）'] : []), '输出（含推理）', '推理（输出子项）', '状态', ...(isClaude ? [] : ['供应商'])],
    csvStatusNotStarted: '尚未开始',
    csvStatusOngoing: '周期进行中',
    csvStatusRecorded: '本机已记录用量',
    csvAllSuppliers: '全部',
  },
};

function readStoredLang() {
  try {
    const saved = typeof localStorage !== 'undefined'
      ? (localStorage.getItem('token-pulse-lang') || localStorage.getItem('usage-panel-lang'))
      : null;
    return saved && Object.hasOwn(I18N, saved) ? saved : 'en';
  } catch { return 'en'; }
}
let lang = readStoredLang();
const t = (key, ...args) => {
  const val = Object.hasOwn(I18N[lang], key) ? I18N[lang][key] : I18N.en[key];
  return typeof val === 'function' ? val(...args) : val;
};
const locale = () => I18N[lang].locale || 'en-US';
const num = value => new Intl.NumberFormat(locale()).format(value || 0);
const formatTime = value => value ? new Intl.DateTimeFormat(locale(), { timeZone: 'Asia/Singapore', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) : '—';
const supplierLabel = value => value === '未标注' ? t('unlabeled') : value;
const TITLE_FALLBACKS = { '任务': 'taskWord', '子代理': 'subagentWord', 'Claude 会话': 'claudeSessionWord', 'Antigravity 会话': 'antigravitySessionWord' };
// Backend fallback titles are stored in Chinese; show them in the selected language.
const titleDisplay = value => String(value ?? '').replace(/^(任务|子代理|Claude 会话|Antigravity 会话)(?= )/, word => t(TITLE_FALLBACKS[word]));
const modelDisplay = value => value === '未知模型' || value === '未记录' ? t('unknownModel') : value;
const THEME_MODES = ['auto', 'light', 'dark'];
const THEME_ICONS = {
  auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18z" fill="currentColor" stroke="none"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  dark: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
};
function readStoredTheme() {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('token-pulse-theme') : null;
    return THEME_MODES.includes(saved) ? saved : 'auto';
  } catch { return 'auto'; }
}
let theme = readStoredTheme();
function applyTheme() {
  const root = document.documentElement;
  if (root?.setAttribute) {
    if (theme === 'auto') root.removeAttribute?.('data-theme');
    else root.setAttribute('data-theme', theme);
  }
  const btn = $('themeToggle'), label = $('themeLabel'), icon = $('themeIcon');
  const text = t(theme === 'light' ? 'themeLight' : theme === 'dark' ? 'themeDark' : 'themeAuto');
  if (label) label.textContent = text;
  if (icon) icon.innerHTML = THEME_ICONS[theme];
  if (btn) {
    const tip = t('themeTitle', text);
    btn.title = tip;
    btn.setAttribute?.('aria-label', tip);
  }
}

let data = null, selectedRange = 'today', paused = false, fetching = false, stopped = false, lastError = '', visibleGroups = [];
let dataFingerprint = '';
let trendRows = [];
let retainedRows = [];
let ratesSyncInfo = { syncing: false, updatedAt: null, total: 0, added: null, error: '' };
const P = window.UsagePeriods;
const Pricing = isClaude ? window.ClaudePricing : isAntigravity ? window.AntigravityPricing : window.UsagePricing;
const taskColumns = isClaude ? 9 : 8, historyColumns = isClaude ? 7 : 6, modelColumns = isClaude ? 7 : 6;
const pageNames = { codex: 'Codex', claude: 'Claude', antigravity: 'Antigravity' };

function renderLanguageOptions() {
  const select = $('langSelect');
  if (!select) return;
  const options = Object.entries(I18N).map(([code, pack]) => `<option value="${escapeHtml(code)}">${escapeHtml(pack.label)}</option>`).join('');
  if (select.innerHTML !== options) select.innerHTML = options;
  select.value = lang;
}

function renderRatesStatus() {
  const statusEl = $('ratesSyncStatus'), btn = $('syncRates');
  if (btn) {
    btn.disabled = ratesSyncInfo.syncing;
    btn.textContent = ratesSyncInfo.syncing ? t('syncingRates') : t('syncRates');
  }
  if (!statusEl) return;
  if (ratesSyncInfo.error) statusEl.textContent = t('ratesSyncFailed', ratesSyncInfo.error);
  else if (ratesSyncInfo.added !== null && ratesSyncInfo.added > 0) statusEl.textContent = t('ratesSyncedAdded', ratesSyncInfo.added, ratesSyncInfo.total);
  else if (ratesSyncInfo.updatedAt) statusEl.textContent = t('ratesSyncedCount', ratesSyncInfo.total, formatTime(ratesSyncInfo.updatedAt));
  else statusEl.textContent = '';
}

function applyStaticLanguage() {
  if (document.documentElement) document.documentElement.lang = t('htmlLang');
  document.title = `${t('appTitle')} · ${pageNames[provider]}`;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  renderLanguageOptions();
  applyTheme();
  $('pause').textContent = paused ? t('resume') : t('pause');
  renderRatesStatus();
  $('pricingPrefix').textContent = t('pricingPrefix');
  $('pricingAnd').textContent = t('pricingAnd');
  $('pricingParenOpen').textContent = t('pricingParenOpen');
  $('pricingSuffix').textContent = t('pricingSuffix');
  if (isClaude) {
    $('pricingSource').textContent = t('anthropicRates');
    $('pricingSource').href = Pricing.source;
  } else if (isAntigravity) {
    $('pricingSource').textContent = t('geminiRates');
    $('pricingSource').href = Pricing.source;
    $('antigravityPricingNote').textContent = t('antigravityNote');
  } else {
    $('pricingSource').textContent = t('openaiRates');
    $('geminiPricingSource').textContent = t('geminiRates');
    $('geminiPricingSource').href = Pricing.geminiSource;
    $('geminiPricingNote').textContent = t('geminiNote');
  }
  updateStatusText();
}

function updateStatusText() {
  if (stopped) $('status').textContent = t('stopped');
  else if (lastError) {
    $('status').textContent = t('disconnected');
    $('error').textContent = t('loadError', lastError);
  } else if (data) {
    $('status').textContent = `${paused ? t('pausedPrefix') : ''}${formatTime(data.scannedAt)}`;
  } else {
    $('status').textContent = paused ? t('paused') : t('loading');
  }
}

for (const [key, id] of [['codex', 'codexTab'], ['claude', 'claudeTab'], ['antigravity', 'antigravityTab']]) {
  if (key === provider) $(id).setAttribute('aria-current', 'page');
  else $(id).removeAttribute('aria-current');
}
if (isClaude) document.body.classList.add('claude');
else if (isAntigravity) document.body.classList.add('antigravity');
applyStaticLanguage();

const money = value => value > 0 && value < 0.0001 ? '<$0.0001' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2 }).format(value);
const expanded = new Set();
function offsetDay(day, offset) { const date = new Date(`${day}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + offset); return date.toISOString().slice(0, 10); }
function markPreset(range) { for (const button of document.querySelectorAll('[data-range]')) button.classList.toggle('active', button.dataset.range === range); }
function setRange(range) {
  selectedRange = range;
  if (data) {
    $('to').value = data.today;
    $('from').value = range === 'today' ? data.today : range === 'week' ? offsetDay(data.today, -6) : range === 'month' ? `${data.today.slice(0, 7)}-01` : '';
    if (range === 'all') $('to').value = '';
  }
  markPreset(range);
  render();
}
function rootFor(session, byId) {
  let current = session, root = current.id;
  const seen = new Set([root]);
  while (current.parentId && !seen.has(current.parentId)) {
    root = current.parentId; seen.add(root);
    if (!byId.has(root)) break;
    current = byId.get(root);
  }
  return root;
}
function supplierFor(model, fallbackProvider) { return window.UsagePricing.splitModel(model, fallbackProvider).provider; }
function selectedSupplier() { return isClaude ? '' : $('supplier').value; }
function matchesSupplier(model, fallbackProvider) {
  const supplier = selectedSupplier();
  return !supplier || supplierFor(model, fallbackProvider) === supplier;
}
function supplierBuckets(session) { return session.buckets.filter(bucket => matchesSupplier(bucket.model, session.provider)); }
function renderSuppliers() {
  if (isClaude) return;
  const suppliers = new Set();
  for (const session of data.sessions) {
    if (!session.buckets.length) suppliers.add(supplierFor('', session.provider));
    for (const bucket of session.buckets) suppliers.add(supplierFor(bucket.model, session.provider));
  }
  for (const row of data.retainedSummaries || []) suppliers.add(supplierFor(row.model, row.provider));
  const select = $('supplier'), previous = select.value;
  const options = `<option value="">${escapeHtml(t('allProviders'))}</option>` + [...suppliers].sort((a, b) => a.localeCompare(b)).map(supplier => `<option value="${escapeHtml(supplier)}">${escapeHtml(supplierLabel(supplier))}</option>`).join('');
  if (select.innerHTML !== options) select.innerHTML = options;
  select.value = suppliers.has(previous) ? previous : '';
}
function selectedGroups(from = $('from').value, to = $('to').value) {
  const byId = new Map([...(data.identities || []), ...data.sessions].map(session => [session.id, session]));
  const groups = new Map();
  for (const session of data.sessions) {
    const buckets = supplierBuckets(session).filter(bucket => (!from || bucket.day >= from) && (!to || bucket.day <= to));
    if (selectedSupplier() && !buckets.length && (session.buckets.length || !matchesSupplier('', session.provider))) continue;
    const stats = empty(), models = new Map();
    let latestAt = '', updates = 0;
    for (const bucket of buckets) {
      sum(stats, bucket);
      if (!models.has(bucket.model)) models.set(bucket.model, empty());
      sum(models.get(bucket.model), bucket);
      updates += bucket.updates;
      if (bucket.latestAt > latestAt) latestAt = bucket.latestAt;
    }
    const sessionDay = session.startedAt ? new Intl.DateTimeFormat('en-CA', { timeZone: data.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(session.startedAt)) : '';
    const rootId = rootFor(session, byId), root = byId.get(rootId);
    if (!groups.has(rootId)) groups.set(rootId, { id: rootId, title: titleDisplay(root?.title) || t('parentTaskFallback', rootId.slice(0, 8)), cwd: root?.cwd || session.cwd,
      stats: empty(), models: new Map(), latestAt: '', updates: 0, sessions: [], searchText: '' });
    const group = groups.get(rootId);
    if (!updates && (session.records || !sessionDay || (from && sessionDay < from) || (to && sessionDay > to))) continue;
    group.searchText += ' ' + [session.title, session.id, session.provider, session.cwd, ...buckets.map(bucket => bucket.model)].join(' ');
    sum(group.stats, stats); group.updates += updates;
    if (latestAt > group.latestAt) group.latestAt = latestAt;
    for (const [model, value] of models) { if (!group.models.has(model)) group.models.set(model, empty()); sum(group.models.get(model), value); }
    group.sessions.push({ ...session, title: titleDisplay(session.title), buckets, stats, models, latestAt, updates });
  }
  const query = $('search').value.trim().toLocaleLowerCase();
  return [...groups.values()].filter(group => group.sessions.length && (!query || [group.title, group.cwd, group.searchText].join(' ').toLocaleLowerCase().includes(query)))
    .sort($('sort').value === 'recent' ? (a, b) => b.latestAt.localeCompare(a.latestAt) : (a, b) => total(b.stats) - total(a.stats));
}
function statsCells(stats, updates, latestAt) {
  const cell = value => `<td class="num">${updates ? num(value) : '—'}</td>`;
  return `${cell(total(stats))}${cell(ordinary(stats))}${cell(stats.cached_input_tokens)}${isClaude ? cell(stats.cache_write_input_tokens) : ''}${cell(stats.output_tokens)}<td class="num sub">${formatTime(latestAt)}</td>`;
}
function taskCostCell(models, updates) {
  const cost = Pricing.estimateModels(models);
  const amount = !updates ? '—' : cost.pricedTokens ? escapeHtml(money(cost.total)) : `<span class="unpriced">${escapeHtml(t('unpriced'))}</span>`;
  const note = updates && cost.unpricedTokens && cost.pricedTokens ? t('unpricedTokensNote', short(cost.unpricedTokens)) : '';
  return `<td class="num"><span class="model-cost">${amount}</span>${note ? `<span class="meta cost-detail">${note}</span>` : ''}</td>`;
}
function render() {
  if (!data) return;
  renderSuppliers();
  visibleGroups = selectedGroups();
  retainedRows = selectedRetainedRows();
  const summary = empty(), modelStats = new Map();
  let sessionCount = 0;
  for (const group of visibleGroups) {
    sum(summary, group.stats); sessionCount += group.sessions.length;
    for (const [model, stats] of group.models) { if (!modelStats.has(model)) modelStats.set(model, empty()); sum(modelStats.get(model), stats); }
  }
  $('total').textContent = num(total(summary)); $('input').textContent = num(ordinary(summary));
  $('totalApprox').textContent = `≈ ${short(total(summary))}`;
  $('cached').textContent = num(summary.cached_input_tokens); $('output').textContent = num(summary.output_tokens);
  $('taskcount').textContent = t('taskCount', visibleGroups.length, sessionCount);
  $('cacheRatio').textContent = summary.input_tokens ? t('cacheHit', (100 * summary.cached_input_tokens / summary.input_tokens).toFixed(1)) : '';
  if (isClaude) $('cacheWrite').textContent = num(summary.cache_write_input_tokens);
  const rows = [];
  for (const group of visibleGroups) {
    const children = group.sessions.filter(session => session.id !== group.id).length;
    const isOpen = expanded.has(group.id);
    const modelNames = [...group.models.keys()].map(modelDisplay);
    const modelLabel = modelNames.join(', ') || '—';
    const workspace = group.cwd?.split(/[\\/]/).filter(Boolean).at(-1) || '';
    rows.push(`<tr><td class="task"><div class="taskline">${children ? `<button class="expand" data-expand="${escapeHtml(group.id)}" aria-label="${escapeHtml(t('expandAria'))}" aria-expanded="${isOpen}">${isOpen ? '▾' : '▸'}</button>` : ''}<span class="title" title="${escapeHtml(group.title)}">${escapeHtml(group.title)}</span>${children ? `<span class="badge">+${children}</span>` : ''}</div><span class="meta" title="${escapeHtml(group.cwd)}">${escapeHtml(workspace)}</span></td>${taskCostCell(group.models, group.updates)}<td class="model" title="${escapeHtml(modelLabel)}">${modelNames.length ? `<span class="model-chip">${escapeHtml(modelLabel)}</span>` : '—'}</td>${statsCells(group.stats, group.updates, group.latestAt)}</tr>`);
    if (children && isOpen) {
      for (const session of [...group.sessions].sort((a, b) => total(b.stats) - total(a.stats))) {
        const label = (session.id === group.id ? t('mainSession') : session.title) + (session.usageSource === 'saved' ? ` · ${t('savedTag')}` : '');
        const sessionModels = [...session.models.keys()].map(modelDisplay);
        const models = sessionModels.join(', ') || '—';
        rows.push(`<tr class="child"><td class="task"><span class="title">${escapeHtml(label)}</span><span class="meta" title="${escapeHtml(session.id)}">${escapeHtml(session.id.slice(0, 8))}</span></td>${taskCostCell(session.models, session.updates)}<td class="model" title="${escapeHtml(models)}">${sessionModels.length ? `<span class="model-chip">${escapeHtml(models)}</span>` : '—'}</td>${statsCells(session.stats, session.updates, session.latestAt)}</tr>`);
      }
    }
  }
  if (retainedRows.length) {
    const amount = retainedRows.reduce((value, row) => value + row.tokens, 0);
    rows.push(`<tr class="child"><td class="task"><span class="title">${escapeHtml(t('retainedTitle'))}</span><span class="meta">${escapeHtml(t('retainedMeta', retainedRows.length))}</span></td><td class="num"><span class="unpriced">—</span></td><td class="model">—</td><td class="num">${amount ? num(amount) : '—'}</td><td colspan="${taskColumns - 4}"></td></tr>`);
  }
  $('tasks').innerHTML = rows.join('') || `<tr><td colspan="${taskColumns}" class="empty">${escapeHtml(t('noRecordsRange'))}</td></tr>`;
  renderModels(modelStats, summary);
  $('source').textContent = t('logsPrefix', (data.sources || [data.source]).join('; '));
  $('coverage').textContent = t('coverage', data.files, data.savedSessionCount);
  const warnings = [];
  if (data.diagnostics.counterResets) warnings.push(t('warnResets', data.diagnostics.counterResets));
  if (data.diagnostics.malformed) warnings.push(t('warnMalformed', data.diagnostics.malformed));
  if (data.errors.length) warnings.push(t('warnErrors', data.errors.length));
  if (data.metadataError) warnings.push(data.metadataError);
  $('notice').textContent = warnings.join('; '); $('notice').style.display = warnings.length ? 'block' : 'none';
  $('export').disabled = !visibleGroups.length && !retainedRows.length;
  renderHistory(summary);
  renderDesktopUsage();
}
function setMeter(id, value) {
  $(id).textContent = value === null ? '—' : `${num(value)}%`;
  const bar = $(`${id}Bar`);
  if (bar) { bar.style.width = `${value || 0}%`; bar.className = value >= 80 ? 'hot' : ''; }
}
function renderDesktopUsage() {
  if (isAntigravity) {
    const hasDetails = data.tokenDetailAvailable ?? data.sessions.some(session => session.records > 0);
    $('tokenEmptyTitle').textContent = t('emptyAntigravityTitle');
    $('tokenEmptyDesc').innerHTML = t('emptyAntigravityDesc');
    $('tokenSections').hidden = !hasDetails;
    $('tokenEmpty').hidden = hasDetails;
    $('export').disabled = !hasDetails;
    return;
  }
  if (!isClaude) return;
  $('tokenEmptyTitle').textContent = t('emptyClaudeTitle');
  $('tokenEmptyDesc').innerHTML = t('emptyClaudeDesc');
  const usage = data.desktopUsage;
  $('desktopUsage').hidden = !usage;
  if (usage) {
    setMeter('desktopFiveHour', usage.fiveHourPercent);
    setMeter('desktopSevenDay', usage.sevenDayPercent);
    $('desktopCoworkLimit').hidden = usage.coworkSevenDayPercent == null;
    $('desktopCoworkSevenDay').textContent = usage.coworkSevenDayPercent == null ? '—' : `${num(usage.coworkSevenDayPercent)}%`;
    $('desktopUsageTime').textContent = t('quotaUpdated', formatTime(usage.recordedAt));
    drawQuota(usage.history || []);
    $('source').textContent += t('quotaSourceSuffix', usage.source);
  }
  const hasDetails = data.tokenDetailAvailable ?? data.sessions.some(session => session.records > 0);
  $('tokenSections').hidden = !hasDetails;
  $('tokenEmpty').hidden = hasDetails;
  $('export').disabled = !hasDetails;
}
function drawQuota(history) {
  const host = $('quotaChart');
  if (history.length < 2) { host.innerHTML = `<div class="empty">${escapeHtml(t('quotaNotEnough'))}</div>`; return; }
  const width = Math.max(320, host.clientWidth - 18 || 800), height = 190, left = 40, right = 10, top = 10, bottom = 24;
  const end = history.at(-1).t, start = Math.max(history[0].t, end - 7 * 86400000);
  const x = t => left + (t - start) / Math.max(1, end - start) * (width - left - right);
  const y = value => top + (1 - value / 100) * (height - top - bottom);
  const parts = [];
  for (const value of [0, 50, 100]) parts.push(`<line class="grid" x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}" stroke-dasharray="3 3"/><text class="axis" x="${left - 6}" y="${y(value) + 4}" text-anchor="end">${value}%</text>`);
  // Label each local midnight in the visible window.
  const dayFormat = new Intl.DateTimeFormat(locale(), { timeZone: 'Asia/Singapore', month: 'numeric', day: 'numeric' });
  for (let ts = Math.ceil((start + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000; ts <= end; ts += 86400000) {
    parts.push(`<line class="grid" x1="${x(ts)}" x2="${x(ts)}" y1="${top}" y2="${height - bottom}" stroke-dasharray="2 4"/><text class="axis" x="${x(ts)}" y="${height - 6}" text-anchor="middle">${dayFormat.format(new Date(ts))}</text>`);
  }
  // Break lines where the desktop app was closed for more than an hour.
  const baseY = y(0).toFixed(1);
  for (const [key, color] of [['sd', 'var(--q-7d)'], ['fh', 'var(--q-5h)']]) {
    let segment = [], xs = [], last = 0;
    const flush = () => {
      if (segment.length > 1) {
        parts.push(`<polygon fill="${color}" fill-opacity="0.1" points="${xs[0]},${baseY} ${segment.join(' ')} ${xs.at(-1)},${baseY}"/>`);
        parts.push(`<polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${segment.join(' ')}"/>`);
      }
      segment = []; xs = [];
    };
    for (const point of history) {
      if (point.t < start || point[key] === null) continue;
      if (last && point.t - last > 3600000) flush();
      const px = x(point.t).toFixed(1);
      xs.push(px);
      segment.push(`${px},${y(point[key]).toFixed(1)}`); last = point.t;
    }
    flush();
  }
  host.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(t('quotaChartAria'))}">${parts.join('')}</svg>`;
}
function renderModels(modelStats, summary) {
  const sortedModels = [...modelStats].sort((a, b) => total(b[1]) - total(a[1]));
  const costs = Pricing.estimateModels(modelStats);
  const { unpricedTokens: unpriced, pricedTokens: priced } = costs;
  const costCell = (count, amount) => `<td class="num">${num(count)}<span class="meta cost-detail">${amount === null ? '' : escapeHtml(money(amount))}</span></td>`;
  $('models').innerHTML = sortedModels.map(([model, stats]) => {
    const ratio = total(summary) ? 100 * total(stats) / total(summary) : 0;
    const cost = Pricing.estimate(model, stats);
    const rateLabel = cost ? `$${cost.rate.input} / $${cost.rate.cached} / $${cost.rate.output}${isClaude ? t('writeRate', cost.rate.write) : ''}` : t('noRate');
    const displayName = modelDisplay(model);
    return `<tr><td class="model-name">${escapeHtml(displayName)}<span class="meta" title="${escapeHtml(t('rateTooltip'))}">${escapeHtml(rateLabel)}</span></td><td class="num">${num(total(stats))}<span class="meta cost-detail share-wrap"><span class="share-bar"><i style="width:${Math.min(100, ratio).toFixed(1)}%"></i></span><span class="share-pct">${ratio.toFixed(1)}%</span></span></td>${costCell(ordinary(stats), cost?.input ?? null)}${costCell(stats.cached_input_tokens, cost?.cached ?? null)}${isClaude ? costCell(stats.cache_write_input_tokens, cost?.write ?? null) : ''}${costCell(stats.output_tokens, cost?.output ?? null)}<td class="num model-cost">${cost ? escapeHtml(money(cost.total)) : `<span class="unpriced">${escapeHtml(t('unpriced'))}</span>`}</td></tr>`;
  }).join('') || `<tr><td colspan="${modelColumns}" class="empty">${escapeHtml(t('noModelUsage'))}</td></tr>`;
  $('modelTotals').innerHTML = sortedModels.length > 1 ? `<tr><td><strong>${escapeHtml(t('modelTotal'))}</strong></td><td class="num">${num(total(summary))}</td>${costCell(ordinary(summary), priced ? costs.input : null)}${costCell(summary.cached_input_tokens, priced ? costs.cached : null)}${isClaude ? costCell(summary.cache_write_input_tokens, priced ? costs.write : null) : ''}${costCell(summary.output_tokens, priced ? costs.output : null)}<td class="num model-cost">${priced ? escapeHtml(money(costs.total)) : '—'}</td></tr>` : '';
  const amount = priced ? money(costs.total) : '—';
  $('estimatedCost').textContent = t('totalAmount', amount); $('heroCost').textContent = amount;
  $('pricingCoverage').textContent = !sortedModels.length ? t('noUsage') : unpriced ? t('tokensUnpriced', short(unpriced)) : t('allPriced');
  $('pricingDate').textContent = isCodex ? `OpenAI ${Pricing.checkedAt} · Gemini ${Pricing.geminiCheckedAt}` : t('ratesChecked', Pricing.checkedAt);
}
function selectedRetainedRows() {
  const source = data.retainedSummaries || [];
  const query = $('search').value.trim().toLocaleLowerCase();
  const categoryMatch = query && 'sessions without detailed logs deleted sessions 无详细日志的对话 已删除的对话'.includes(query);
  return source.filter(row => matchesSupplier(row.model, row.provider) && (!query || categoryMatch || [row.title, row.id, row.cwd, row.model].join(' ').toLocaleLowerCase().includes(query)));
}
function effectiveRange() {
  const recordedDays = data.sessions.flatMap(session => supplierBuckets(session).map(bucket => bucket.day)).sort();
  return { start: $('from').value || recordedDays[0] || data.today, end: $('to').value || recordedDays.at(-1) || data.today };
}
function changeLabel(current, previous) {
  if (!previous) return current ? t('noPrior') : '';
  const delta = (current - previous) / previous * 100;
  return `${delta > 0 ? '↑' : delta < 0 ? '↓' : ''}${Math.abs(delta).toFixed(1)}%`;
}
function dailyData(groups, start, end) {
  const days = new Map();
  for (const group of groups) for (const session of group.sessions) for (const bucket of session.buckets) {
    if (bucket.day < start || bucket.day > end) continue;
    if (!days.has(bucket.day)) days.set(bucket.day, empty());
    sum(days.get(bucket.day), bucket);
  }
  return days;
}
function renderHistory(summary) {
  const range = effectiveRange();
  const previousRange = P.previous(range.start, range.end, selectedRange);
  const prior = empty(); for (const group of selectedGroups(previousRange.start, previousRange.end)) sum(prior, group.stats);
  $('compareRange').textContent = t('compareRange', range.start, range.end, previousRange.start, previousRange.end);
  const metrics = [['totalDelta', total(summary), total(prior)], ['inputDelta', ordinary(summary), ordinary(prior)], ['cachedDelta', summary.cached_input_tokens, prior.cached_input_tokens], ['outputDelta', summary.output_tokens, prior.output_tokens]];
  if (isClaude) metrics.push(['cacheWriteDelta', summary.cache_write_input_tokens, prior.cache_write_input_tokens]);
  for (const [id, current, previous] of metrics) {
    $(id).textContent = changeLabel(current, previous);
    $(id).className = `delta${previous && current > previous ? ' up' : previous && current < previous ? ' down' : ''}`;
    $(id).title = t('priorTitle', num(previous));
  }
  const earliest = data.sessions.flatMap(session => supplierBuckets(session).map(bucket => bucket.day)).sort()[0];
  $('historyCoverage').textContent = earliest ? t('earliestRecord', earliest) : '';
  const daily = dailyData(visibleGroups, range.start, range.end);
  const mode = $('trendMode').value;
  trendRows = P.enumerate(range.start, range.end, mode).map(period => ({ ...period, stats: empty() }));
  const byKey = new Map(trendRows.map(row => [row.key, row]));
  for (const [day, stats] of daily) { const row = byKey.get(P.valueFor(mode, day)); if (row) sum(row.stats, stats); }
  const clipped = mode !== 'day' && (trendRows[0]?.start < range.start || trendRows.at(-1)?.end > range.end);
  $('historyRows').innerHTML = [...trendRows].reverse().map(row => {
    const index = trendRows.indexOf(row), previous = index ? total(trendRows[index - 1].stats) : null;
    if (row.start > data.today) return `<tr data-period-start="${row.start}" data-period-end="${row.end}"><td>${escapeHtml(row.label)}</td>${'<td class="num">—</td>'.repeat(isClaude ? 5 : 4)}<td class="num">${escapeHtml(t('notStarted'))}</td></tr>`;
    return `<tr data-period-start="${row.start < range.start ? range.start : row.start}" data-period-end="${row.end > range.end ? range.end : row.end}"><td>${escapeHtml(row.label)}${clipped && (row.start < range.start || row.end > range.end) ? escapeHtml(t('partialTag')) : ''}</td><td class="num">${num(total(row.stats))}</td><td class="num">${num(ordinary(row.stats))}</td><td class="num">${num(row.stats.cached_input_tokens)}</td>${isClaude ? `<td class="num">${num(row.stats.cache_write_input_tokens)}</td>` : ''}<td class="num">${num(row.stats.output_tokens)}</td><td class="num">${previous === null ? '—' : changeLabel(total(row.stats), previous) || '—'}</td></tr>`;
  }).join('') || `<tr><td colspan="${historyColumns}" class="empty">${escapeHtml(t('noHistoryRecords'))}</td></tr>`;
  const observedEnd = range.end < data.today ? range.end : data.today;
  const dayCount = Math.max(0, P.days(range.start, observedEnd));
  const active = [...daily].filter(([, value]) => total(value) > 0);
  const peak = [...active].sort((a, b) => total(b[1]) - total(a[1]))[0];
  const largest = [...visibleGroups].sort((a, b) => total(b.stats) - total(a.stats))[0];
  const stats = [
    [t('statDailyAvg'), dayCount ? short(Math.round(total(summary) / dayCount)) : '—', t('statDays', dayCount)],
    [t('statActiveDays'), `${active.length}`, t('statOfDays', dayCount)],
    [t('statPeakDay'), peak ? short(total(peak[1])) : '—', peak?.[0] || ''],
    [t('statTopTask'), largest?.updates ? short(total(largest.stats)) : '—', largest?.title || ''],
  ];
  $('statistics').innerHTML = stats.map(([label, value, note]) => `<div><div class="label">${escapeHtml(label)}</div><div class="stat-value">${value}</div><div class="stat-note" title="${escapeHtml(note)}">${escapeHtml(note)}</div></div>`).join('');
  drawTrend(range);
}
function drawTrend(range) {
  hideChartTip();
  if (!trendRows.length) { $('trend').innerHTML = `<div class="empty">${escapeHtml(t('noTrendData'))}</div>`; return; }
  const width = Math.max($('trend').clientWidth - 24 || 900, trendRows.length * 14), height = 230, left = 52, right = 12, top = 14, bottom = 30;
  const plotHeight = height - top - bottom, plotWidth = width - left - right;
  const maximum = Math.max(1, ...trendRows.map(row => total(row.stats)));
  const elements = [];
  for (let i = 0; i <= 4; i++) {
    const y = top + plotHeight * i / 4;
    elements.push(`<line class="grid" x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" stroke-dasharray="3 3"/><text class="axis" x="${left - 8}" y="${y + 4}" text-anchor="end">${short(maximum * (1 - i / 4))}</text>`);
  }
  const step = plotWidth / trendRows.length, barWidth = Math.max(2, Math.min(40, step * .62));
  const stride = Math.max(1, Math.ceil(trendRows.length / Math.max(4, Math.floor(plotWidth / 70))));
  trendRows.forEach((row, index) => {
    const x = left + step * (index + .5) - barWidth / 2;
    let y = top + plotHeight;
    elements.push(`<g class="trend-bar" tabindex="0" role="button" data-trend-index="${index}" aria-label="${escapeHtml(t('viewPeriodAria', row.label))}" data-period-start="${row.start < range.start ? range.start : row.start}" data-period-end="${row.end > range.end ? range.end : row.end}"><title>${escapeHtml(row.label)}\n${t('tooltipTotal')} ${num(total(row.stats))}\n${t('input')} ${num(ordinary(row.stats))}\n${t('cacheRead')} ${num(row.stats.cached_input_tokens)}${isClaude ? `\n${t('cacheWrite')} ${num(row.stats.cache_write_input_tokens)}` : ''}\n${t('output')} ${num(row.stats.output_tokens)}</title><rect class="hit" x="${x - 2}" y="${top}" width="${barWidth + 4}" height="${plotHeight}" fill="transparent"/>`);
    const segments = [[ordinary(row.stats), 's-input'], [row.stats.cached_input_tokens, 's-cached'], ...(isClaude ? [[row.stats.cache_write_input_tokens, 's-write']] : []), [row.stats.output_tokens, 's-output']];
    for (const [value, className] of segments) {
      const barHeight = value / maximum * plotHeight; y -= barHeight;
      if (barHeight > 0) elements.push(`<rect class="${className}" x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" rx="${Math.min(3, barWidth / 3)}"/>`);
    }
    elements.push('</g>');
    if (index % stride === 0 || index === trendRows.length - 1) elements.push(`<text class="axis" x="${x + barWidth / 2}" y="${height - 10}" text-anchor="middle">${escapeHtml(row.key.slice(5))}</text>`);
  });
  $('trend').innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="${width}" role="img" aria-label="${escapeHtml(t('trendAria'))}">${elements.join('')}</svg>`;
}
function applyHistory() {
  const range = P.bounds($('historyMode').value, $('period').value);
  if (!range) return;
  selectedRange = `history-${$('historyMode').value}`;
  $('from').value = range.start; $('to').value = range.end;
  markPreset(null);
  render();
}
function moveHistory(direction) {
  const mode = $('historyMode').value;
  const current = P.bounds(mode, $('period').value);
  if (!current) return;
  $('period').value = mode === 'month' ? P.monthOffset($('period').value, direction) : P.valueFor(mode, P.offset(current.start, direction * (mode === 'week' ? 7 : 1)));
  applyHistory();
}
function focusPeriod(event) {
  const row = event.target.closest('[data-period-start]');
  if (!row) return;
  $('from').value = row.dataset.periodStart; $('to').value = row.dataset.periodEnd;
  selectedRange = 'custom';
  markPreset(null);
  render();
}
async function refresh() {
  if (fetching || stopped) return;
  fetching = true;
  try {
    const response = await fetch(`/api/usage?provider=${provider}`, { cache: 'no-store' });
    const next = await response.json();
    if (!response.ok) throw new Error(next.error || t('readFailed'));
    // Polling returns a fresh scannedAt every time. Re-render only when the usage itself
    // changed, so hover tooltips, focus and text selection survive idle refreshes.
    const { scannedAt: _scannedAt, ...content } = next;
    const fingerprint = JSON.stringify(content), changed = fingerprint !== dataFingerprint;
    dataFingerprint = fingerprint;
    const dayChanged = data && data.today !== next.today;
    const first = !data; data = next; lastError = '';
    if (first) { $('period').value = data.today; setRange(selectedRange); }
    else if (dayChanged && ['today', 'week', 'month', 'all'].includes(selectedRange)) setRange(selectedRange);
    else if (changed) render();
    $('error').style.display = 'none';
    $('dot').classList.toggle('off', paused);
    updateStatusText();
  } catch (error) {
    lastError = error.message;
    $('dot').classList.add('off');
    updateStatusText();
    $('error').style.display = 'block';
  } finally { fetching = false; }
}
function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
function download(rows, name) {
  const blob = new Blob(['\ufeff' + rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function exportCsv() {
  if (!data) return;
  const rows = [t('csvTaskHeaders', isClaude)];
  for (const group of visibleGroups) for (const session of group.sessions) {
    const cost = Pricing.estimateModels(session.models);
    const state = !session.updates ? t('csvNoReports') : cost.unpricedTokens ? cost.pricedTokens ? t('csvPartialPriced') : t('unpriced') : t('csvPriced');
    const extra = isClaude ? session.stats.cache_write_1h_input_tokens
      : [...new Set([...session.models.keys()].map(model => supplierLabel(supplierFor(model, session.provider))))].join(', ') || supplierLabel(supplierFor('', session.provider));
    rows.push([group.title, session.title, session.id, session.id === group.id ? t('mainSession') : t('csvChildSession'), [...session.models.keys()].join(', '), $('from').value, $('to').value, total(session.stats), session.stats.input_tokens, ordinary(session.stats), session.stats.cached_input_tokens, session.stats.cache_write_input_tokens, session.stats.output_tokens, isClaude ? '' : session.stats.reasoning_output_tokens, session.updates, t('csvSelectedRange'), cost.pricedTokens ? Number(cost.total.toFixed(8)) : '', cost.unpricedTokens, state, extra]);
  }
  if (retainedRows.length) {
    const suppliers = isClaude ? '' : [...new Set(retainedRows.map(row => supplierLabel(supplierFor(row.model, row.provider))))].join(', ');
    rows.push([t('retainedTitle'), t('taskCount', retainedRows.length, retainedRows.length), '', t('csvRetainedType'), '', '', '', retainedRows.reduce((value, row) => value + row.tokens, 0), '', '', '', '', '', '', '', t('csvRetainedScope'), '', '', t('csvRetainedStatus'), suppliers]);
  }
  download(rows, `${provider}-usage-${data.today}.csv`);
}
function setLanguage(next) {
  if (!Object.hasOwn(I18N, next)) return;
  lang = next;
  try { if (typeof localStorage !== 'undefined') localStorage.setItem('token-pulse-lang', lang); } catch {}
  applyStaticLanguage();
  render();
}
function applyExtraRates(payload, added = null) {
  if (!payload || (!payload.codex && !payload.claude)) return false;
  window.UsagePricing?.setExtraRates?.(payload.codex);
  window.ClaudePricing?.setExtraRates?.(payload.claude);
  const totalCount = Object.keys(payload.codex || {}).length + Object.keys(payload.claude || {}).length;
  ratesSyncInfo = { syncing: false, updatedAt: payload.updatedAt || null, total: totalCount, added, error: '' };
  renderRatesStatus();
  return true;
}
async function loadSavedRates() {
  try {
    const response = await fetch('/api/rates', { cache: 'no-store' });
    if (!response.ok) return;
    const payload = await response.json();
    if (applyExtraRates(payload)) render();
  } catch {}
}
async function syncRates() {
  if (ratesSyncInfo.syncing || stopped) return;
  ratesSyncInfo = { ...ratesSyncInfo, syncing: true, error: '' };
  renderRatesStatus();
  try {
    const response = await fetch('/api/sync-rates', { method: 'POST' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || t('readFailed'));
    applyExtraRates(payload, payload.addedCount ?? 0);
    render();
  } catch (error) {
    ratesSyncInfo = { ...ratesSyncInfo, syncing: false, added: null, error: error.message };
    renderRatesStatus();
  }
}
for (const button of document.querySelectorAll('[data-range]')) button.addEventListener('click', () => setRange(button.dataset.range));
$('langSelect')?.addEventListener('change', event => setLanguage(event.target.value));
$('themeToggle')?.addEventListener('click', () => {
  theme = THEME_MODES[(THEME_MODES.indexOf(theme) + 1) % THEME_MODES.length];
  try { if (typeof localStorage !== 'undefined') localStorage.setItem('token-pulse-theme', theme); } catch {}
  applyTheme();
});
function hideChartTip() { const tip = $('chartTip'); if (tip) tip.hidden = true; }
function showChartTip(bar, clientX, clientY) {
  const tip = $('chartTip'), row = trendRows[Number(bar?.dataset?.trendIndex)];
  if (!tip || !row) { hideChartTip(); return; }
  const stats = row.stats;
  const items = [
    ['s-input', t('input'), ordinary(stats)],
    ['s-cached', t('cacheRead'), stats.cached_input_tokens],
    ...(isClaude ? [['s-write', t('cacheWrite'), stats.cache_write_input_tokens]] : []),
    ['s-output', t('output'), stats.output_tokens],
  ];
  tip.innerHTML = `<div class="chart-tip-head"><span>${escapeHtml(row.label)}</span><span>${num(total(stats))}</span></div>${items.map(([cls, label, val]) => `<div class="chart-tip-row"><span><i class="${cls}"></i>${escapeHtml(label)}</span><strong>${num(val)}</strong></div>`).join('')}<div class="chart-tip-hint">${escapeHtml(t('clickToFilter'))}</div>`;
  tip.hidden = false;
  const vw = window.innerWidth || 1200, vh = window.innerHeight || 800;
  const tw = tip.offsetWidth || 200, th = tip.offsetHeight || 130;
  const left = Math.min(vw - tw - 12, Math.max(12, clientX + 14));
  const top = clientY + 14 + th > vh - 12 ? Math.max(12, clientY - th - 14) : clientY + 14;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
$('trend').addEventListener('mousemove', event => {
  const bar = event.target?.closest?.('[data-trend-index]');
  if (!bar) { hideChartTip(); return; }
  showChartTip(bar, event.clientX, event.clientY);
});
$('trend').addEventListener('mouseleave', hideChartTip);
$('trend').addEventListener('focusin', event => {
  const bar = event.target?.closest?.('[data-trend-index]');
  if (!bar || !bar.getBoundingClientRect) return;
  const rect = bar.getBoundingClientRect();
  showChartTip(bar, rect.left + rect.width / 2, rect.top + 16);
});
$('trend').addEventListener('focusout', hideChartTip);
window.addEventListener?.('scroll', hideChartTip, true);
$('syncRates')?.addEventListener('click', syncRates);
$('supplier').addEventListener('change', render);
for (const id of ['from', 'to']) $(id).addEventListener('change', () => { if ($('from').value && $('to').value && $('from').value > $('to').value) $(id === 'from' ? 'to' : 'from').value = $(id).value; selectedRange = 'custom'; markPreset(null); render(); });
$('historyMode').addEventListener('change', () => { const mode = $('historyMode').value; const day = $('from').value || data?.today || new Date().toISOString().slice(0, 10); $('period').type = mode === 'day' ? 'date' : mode; $('period').value = P.valueFor(mode, day); applyHistory(); });
$('period').addEventListener('change', applyHistory);
$('previousPeriod').addEventListener('click', () => moveHistory(-1)); $('nextPeriod').addEventListener('click', () => moveHistory(1));
$('trendMode').addEventListener('change', render); $('trend').addEventListener('click', focusPeriod); $('historyRows').addEventListener('click', focusPeriod);
$('trend').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); focusPeriod(event); } });
$('exportSummary').addEventListener('click', () => {
  if (!data) return;
  const range = effectiveRange();
  const rows = [t('csvSummaryHeaders', isClaude), ...trendRows.map(row => [row.key, row.start < range.start ? range.start : row.start, row.end > range.end ? range.end : row.end, ...(row.start > data.today ? [...Array(isClaude ? 7 : 5).fill(''), t('csvStatusNotStarted')] : [total(row.stats), ordinary(row.stats), row.stats.cached_input_tokens, ...(isClaude ? [row.stats.cache_write_input_tokens, row.stats.cache_write_1h_input_tokens] : []), row.stats.output_tokens, isClaude ? '' : row.stats.reasoning_output_tokens, row.end >= data.today ? t('csvStatusOngoing') : t('csvStatusRecorded')]), ...(isClaude ? [] : [supplierLabel(selectedSupplier()) || t('csvAllSuppliers')])])];
  download(rows, `${provider}-summary-${$('trendMode').value}-${data.today}.csv`);
});
$('search').addEventListener('input', render); $('sort').addEventListener('change', render);
$('tasks').addEventListener('click', event => { const button = event.target.closest('[data-expand]'); if (!button) return; const id = button.dataset.expand; if (expanded.has(id)) expanded.delete(id); else expanded.add(id); render(); });
$('pause').addEventListener('click', () => { paused = !paused; $('pause').textContent = paused ? t('resume') : t('pause'); $('dot').classList.toggle('off', paused); if (paused) updateStatusText(); else $('status').textContent = t('resuming'); if (!paused) refresh(); });
$('refresh').addEventListener('click', refresh); $('export').addEventListener('click', exportCsv);
$('stop').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/shutdown', { method: 'POST' });
    if (!response.ok) throw new Error(t('stopFailed'));
    stopped = true; $('dot').classList.add('off'); updateStatusText();
    for (const id of ['pause', 'refresh', 'stop']) $(id).disabled = true;
  } catch (error) { $('error').textContent = error.message; $('error').style.display = 'block'; }
});
let resizeTimer;
window.addEventListener?.('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });
loadSavedRates();
refresh(); setInterval(() => { if (!paused && !document.hidden) refresh(); }, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !paused) refresh(); });
