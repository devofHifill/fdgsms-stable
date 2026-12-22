// dateRangeFilter.js -> narrowing a list to a day or a range (P11).
//
// The dates arrive as plain YYYY-MM-DD, which is a calendar day with no time
// and no zone. Which instants that day covers depends on the account timezone
// (P23), so "22 December" in New York is not the same window as "22 December"
// in UTC, and a filter built from the browser's clock would quietly drop or
// add conversations around midnight.

import { zonedDateTimeToDate } from "./timezone.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Shape only: 2026-02-31 passes this.
export function isDateString(value) {
  return DATE_RE.test(String(value ?? "").trim());
}

// A date that exists. Date.UTC rolls 31 February over into March rather than
// refusing it, so a bad date would otherwise be silently answered with a
// different day's conversations; the round-trip is what catches it.
export function isRealDate(value) {
  if (!isDateString(value)) return false;
  const [y, m, d] = String(value).trim().split("-").map(Number);
  const asDate = new Date(Date.UTC(y, m - 1, d));
  return (
    asDate.getUTCFullYear() === y &&
    asDate.getUTCMonth() === m - 1 &&
    asDate.getUTCDate() === d
  );
}

// Calendar arithmetic, not "+24 hours": a day is 23 or 25 hours long when the
// clocks change, so adding a fixed number of hours would land in the wrong
// place twice a year.
export function nextCalendarDay(dateStr) {
  if (!isDateString(dateStr)) return null;
  const [y, m, d] = String(dateStr).trim().split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d));
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

// { ok: true, filter } or { ok: false, message }.
//
// `to` is inclusive of the whole day: a request for 22 December covers it up
// to midnight, which is what someone picking one date in a date box means.
// That is done with `$lt` on the start of the 23rd rather than `$lte` on
// 23:59:59, so nothing in the last second of the day is lost.
export function buildDateRangeFilter({ from, to, timeZone, field = "lastMessageAt" } = {}) {
  const rawFrom = String(from ?? "").trim();
  const rawTo = String(to ?? "").trim();

  if (!rawFrom && !rawTo) return { ok: true, filter: {} };

  if (rawFrom && !isRealDate(rawFrom)) {
    return { ok: false, message: "from must be a real date like 2026-12-22" };
  }
  if (rawTo && !isRealDate(rawTo)) {
    return { ok: false, message: "to must be a real date like 2026-12-22" };
  }
  if (rawFrom && rawTo && rawFrom > rawTo) {
    // Safe as a string compare: YYYY-MM-DD sorts the same as the date it names.
    return { ok: false, message: "from is after to" };
  }

  const range = {};

  if (rawFrom) {
    const start = zonedDateTimeToDate(rawFrom, "00:00", timeZone);
    if (!start) return { ok: false, message: "from is not a real date" };
    range.$gte = start;
  }

  if (rawTo) {
    const dayAfter = nextCalendarDay(rawTo);
    const end = zonedDateTimeToDate(dayAfter, "00:00", timeZone);
    if (!end) return { ok: false, message: "to is not a real date" };
    range.$lt = end;
  }

  return { ok: true, filter: { [field]: range } };
}
