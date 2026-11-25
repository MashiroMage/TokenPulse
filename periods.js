(function (scope) {
  'use strict';
  const parse = day => new Date(`${day}T12:00:00Z`);
  const iso = date => date.toISOString().slice(0, 10);
  function offset(day, count) { const date = parse(day); date.setUTCDate(date.getUTCDate() + count); return iso(date); }
  function days(start, end) { return Math.round((parse(end) - parse(start)) / 86400000) + 1; }
  function weekStart(day) { return offset(day, -((parse(day).getUTCDay() + 6) % 7)); }
  function weekValue(day) {
    const thursday = parse(offset(weekStart(day), 3));
    const year = thursday.getUTCFullYear();
    const number = Math.floor((parse(weekStart(day)) - parse(weekStart(`${year}-01-04`))) / 604800000) + 1;
    return `${year}-W${String(number).padStart(2, '0')}`;
  }
  function monthOffset(month, count) {
    const date = parse(`${month}-01`); date.setUTCMonth(date.getUTCMonth() + count); return iso(date).slice(0, 7);
  }
  function bounds(mode, value) {
    if (mode === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return { start: value, end: value };
    if (mode === 'month' && /^\d{4}-\d{2}$/.test(value)) return { start: `${value}-01`, end: offset(`${monthOffset(value, 1)}-01`, -1) };
    if (mode === 'week' && /^\d{4}-W\d{2}$/.test(value)) {
      const [year, number] = value.split('-W');
      const start = offset(weekStart(`${year}-01-04`), (Number(number) - 1) * 7);
      return { start, end: offset(start, 6) };
    }
    return null;
  }
  function valueFor(mode, day) { return mode === 'month' ? day.slice(0, 7) : mode === 'week' ? weekValue(day) : day; }
  function previous(start, end, kind) {
    if (kind === 'month' || kind === 'history-month') {
      const range = bounds('month', monthOffset(start.slice(0, 7), -1));
      if (kind === 'month') range.end = [range.end, offset(range.start, days(start, end) - 1)].sort()[0];
      return range;
    }
    const count = days(start, end);
    return { start: offset(start, -count), end: offset(start, -1) };
  }
  function enumerate(start, end, mode) {
    if (!start || !end || start > end) return [];
    let cursor = mode === 'month' ? `${start.slice(0, 7)}-01` : mode === 'week' ? weekStart(start) : start;
    const result = [];
    while (cursor <= end) {
      const range = bounds(mode, valueFor(mode, cursor));
      result.push({ ...range, key: valueFor(mode, cursor), label: mode === 'week' ? `${range.start} – ${range.end}` : valueFor(mode, cursor) });
      cursor = offset(range.end, 1);
      // One slot per time bucket. Long histories remain browsable by week/month.
      if (result.length >= 2000) break;
    }
    return result;
  }
  const api = { offset, days, weekStart, weekValue, monthOffset, bounds, valueFor, previous, enumerate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.UsagePeriods = api;
})(typeof window !== 'undefined' ? window : globalThis);
