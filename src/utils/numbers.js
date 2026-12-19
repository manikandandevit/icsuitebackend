// Calculations for agents. The AI only passes the numbers in, so results are never guessed.

const round = (n) => Math.round(n * 10000) / 10000;
const average = (list) => list.reduce((sum, n) => sum + n, 0) / list.length;

function median(list) {
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
export const onlyNumbers = (values) => (Array.isArray(values) ? values.filter(isNumber) : []);

// Straight line through the values: value = start + slope * position
function trendLine(list) {
  const midX = (list.length - 1) / 2;
  const midY = average(list);
  const spread = list.reduce((sum, _, x) => sum + (x - midX) ** 2, 0);
  const slope = spread ? list.reduce((sum, y, x) => sum + (x - midX) * (y - midY), 0) / spread : 0;
  return { slope, start: midY - slope * midX, midX, spread };
}

// Positions of values that are far away from the others
function unusual(values) {
  const list = onlyNumbers(values);
  if (list.length < 5) return [];
  const mid = median(list);
  const typical = median(list.map((n) => Math.abs(n - mid))) * 1.4826;
  const limit = typical > 0 ? typical * 3.5 : Math.abs(mid) * 0.5;
  return values.flatMap((v, i) => (isNumber(v) && Math.abs(v - mid) > limit ? [i] : []));
}

export function describeNumbers({ name, labels = [], values }) {
  const list = onlyNumbers(values);
  if (!list.length) return { name, error: "No numbers were given" };
  const mean = average(list);
  const first = list[0];
  const change = list[list.length - 1] - first;
  const { slope } = trendLine(list);
  const labelOf = (i) => labels[i] ?? `Value ${i + 1}`;
  const flat = Math.abs(slope) * (list.length - 1) < Math.abs(mean) * 0.02;
  return {
    name,
    count: list.length,
    missing: values.length - list.length,
    total: round(list.reduce((sum, n) => sum + n, 0)),
    average: round(mean),
    median: round(median(list)),
    lowest: { label: labelOf(values.indexOf(Math.min(...list))), value: Math.min(...list) },
    highest: { label: labelOf(values.indexOf(Math.max(...list))), value: Math.max(...list) },
    changeFirstToLast: round(change),
    changePercent: first ? round((change / Math.abs(first)) * 100) : null,
    trend: list.length < 3 ? "not enough values" : flat ? "flat" : slope > 0 ? "rising" : "falling",
    unusual: unusual(values).map((i) => ({ label: labelOf(i), value: values[i] })),
  };
}

// Next values if the trend goes on, with the range they will most likely fall in
export function forecastNumbers({ name, values, periods }) {
  const list = onlyNumbers(values);
  if (list.length < 4) return { name, error: "At least 4 past values are needed for a forecast" };
  const { slope, start, midX, spread } = trendLine(list);
  const n = list.length;
  const misses = list.reduce((sum, y, x) => sum + (y - (start + slope * x)) ** 2, 0);
  const total = list.reduce((sum, y) => sum + (y - average(list)) ** 2, 0);
  const fit = total ? 1 - misses / total : 1;
  const error = Math.sqrt(misses / (n - 2));
  const count = Math.min(12, Math.max(1, Math.round(periods) || 1));
  return {
    name,
    method: "Straight-line trend of the past values",
    basedOn: n,
    confidence: n >= 8 && fit >= 0.7 ? "high" : fit >= 0.4 ? "medium" : "low",
    forecast: Array.from({ length: count }, (_, i) => {
      const x = n + i;
      const value = start + slope * x;
      const margin = 2 * error * Math.sqrt(1 + 1 / n + (x - midX) ** 2 / spread);
      return { period: i + 1, value: round(value), from: round(value - margin), to: round(value + margin) };
    }),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

// limits: [{ name, value, min, max }], dates: [{ name, date }], series: [{ name, labels, values }]
export function findRisks({ limits = [], dates = [], series = [] }, now = new Date()) {
  const risks = [];
  const add = (level, name, reason) => risks.push({ level, name, reason });

  for (const { name, value, min, max } of limits) {
    if (!isNumber(value)) {
      add("medium", name, "The value is missing");
      continue;
    }
    const over = isNumber(max) && value > max;
    const under = isNumber(min) && value < min;
    if (!over && !under) continue;
    const limit = over ? max : min;
    const far = limit ? Math.abs((value - limit) / limit) > 0.2 : true;
    add(far ? "high" : "medium", name, `${value} is ${over ? "above the maximum" : "below the minimum"} of ${limit}`);
  }
  for (const { name, date } of dates) {
    const at = new Date(date);
    if (Number.isNaN(at.getTime())) {
      add("medium", name, "The date is missing or cannot be read");
      continue;
    }
    const days = Math.ceil((at - now) / DAY_MS);
    if (days < 0) add("high", name, `Expired ${-days} day(s) ago`);
    else if (days <= 30) add("medium", name, `Ends in ${days} day(s)`);
  }
  for (const { name, labels = [], values } of series) {
    const list = Array.isArray(values) ? values : [];
    const missing = list.length - onlyNumbers(list).length;
    if (missing) add("medium", name, `${missing} value(s) are missing`);
    for (const i of unusual(list)) add("medium", name, `${labels[i] ?? `Value ${i + 1}`}: ${list[i]} is far from the other values`);
  }
  const order = { high: 0, medium: 1 };
  return risks.sort((a, b) => order[a.level] - order[b.level]);
}
