export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

export function isTimeZone(zone) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// Year, month, day, hour and minute on the clock of a time zone
function clockIn(zone, date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

// The moment when the clock in a time zone shows this date and time
export function dateInZone(zone, { year, month, day, hour = 0, minute = 0 }) {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let at = wanted;
  // Twice, because the offset can change (summer time) between the first guess and the result
  for (let i = 0; i < 2; i++) {
    const c = clockIn(zone, new Date(at));
    at += wanted - Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute);
  }
  return new Date(at);
}

// When an agent runs next. every: off, hourly, daily or weekly. weekday: 0 is Sunday.
export function nextRun({ every, time, weekday, timeZone }, after = new Date()) {
  if (every === "hourly") return new Date(after.getTime() + 60 * 60 * 1000);
  if (every !== "daily" && every !== "weekly") return null;
  const [hour, minute] = time.split(":").map(Number);
  const today = clockIn(timeZone, after);
  for (let add = 0; add <= 8; add++) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + add));
    if (every === "weekly" && day.getUTCDay() !== weekday) continue;
    const at = dateInZone(timeZone, { year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate(), hour, minute });
    if (at > after) return at;
  }
  return null;
}

// "2026-12-25" ends at the end of that day. A full date with time is used as it is.
export function readDueDate(text, timeZone = DEFAULT_TIME_ZONE) {
  const value = String(text || "").trim();
  if (!value) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const local = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/.exec(value);
  if (day) return dateInZone(timeZone, { year: +day[1], month: +day[2], day: +day[3], hour: 23, minute: 59 });
  if (local) return dateInZone(timeZone, { year: +local[1], month: +local[2], day: +local[3], hour: +local[4], minute: +local[5] });
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

export const dateText = (timeZone = DEFAULT_TIME_ZONE, date = new Date()) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
