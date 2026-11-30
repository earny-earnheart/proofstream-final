var CHI = "America/Chicago";
function zoneOffsetMs(date, timeZone) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
  const parts = Object.fromEntries(dtf.formatToParts(date).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - date.getTime();
}
function zonedTimeToUtc(y, mo, d, h, mi, timeZone = CHI) {
  const utcGuess = new Date(Date.UTC(y, mo - 1, d, h, mi, 0));
  const offset = zoneOffsetMs(utcGuess, timeZone);
  const corrected = new Date(utcGuess.getTime() - offset);
  const offset2 = zoneOffsetMs(corrected, timeZone);
  if (offset2 !== offset) return new Date(utcGuess.getTime() - offset2);
  return corrected;
}
function chicagoDateParts(date = new Date()) {
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: CHI,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  const [year, month, day] = dtf.format(date).split("-").map(Number);
  return { year, month, day };
}
function addCalendarDays(y, m, d, delta) {
  const utc = new Date(Date.UTC(y, m - 1, d + delta));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}
function dayWindow(date = new Date()) {
  const today = chicagoDateParts(date);
  const yesterday = addCalendarDays(today.year, today.month, today.day, -1);
  const start = zonedTimeToUtc(yesterday.year, yesterday.month, yesterday.day, 0, 0);
  const end = zonedTimeToUtc(today.year, today.month, today.day, 0, 0);
  const overnightStart = zonedTimeToUtc(yesterday.year, yesterday.month, yesterday.day, 17, 30);
  const pad = (n) => String(n).padStart(2, "0");
  const id = `${today.year}-${pad(today.month)}-${pad(today.day)}`;
  const yid = `${yesterday.year}-${pad(yesterday.month)}-${pad(yesterday.day)}`;
  return {
    briefing_id: id,
    yesterday: yid,
    start: start.toISOString(),
    end: end.toISOString(),
    overnightStart: overnightStart.toISOString()
  };
}

export { CHI, dayWindow };
