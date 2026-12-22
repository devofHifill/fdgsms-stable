import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDateRangeFilter,
  nextCalendarDay,
  isDateString,
  isRealDate,
} from "../utils/dateRangeFilter.js";

const TZ = "America/New_York";
const range = (args) => buildDateRangeFilter({ timeZone: TZ, ...args }).filter.lastMessageAt;

test("no dates means no filter at all", () => {
  for (const args of [{}, { from: "", to: "" }, { from: null, to: undefined }]) {
    const out = buildDateRangeFilter({ timeZone: TZ, ...args });
    assert.equal(out.ok, true);
    assert.deepEqual(out.filter, {});
  }
});

test("one day covers that whole day in the account timezone", () => {
  const r = range({ from: "2026-12-22", to: "2026-12-22" });
  // 22 Dec 2026 is EST (UTC-5), so the day runs 05:00 to 05:00 UTC.
  assert.equal(r.$gte.toISOString(), "2026-12-22T05:00:00.000Z");
  assert.equal(r.$lt.toISOString(), "2026-12-23T05:00:00.000Z");
});

test("the last second of the day is inside the range", () => {
  const r = range({ from: "2026-12-22", to: "2026-12-22" });
  const lastSecond = new Date("2026-12-23T04:59:59.999Z"); // 23:59:59.999 in New York
  assert.ok(lastSecond >= r.$gte && lastSecond < r.$lt);
});

test("midnight the next morning is outside it", () => {
  const r = range({ from: "2026-12-22", to: "2026-12-22" });
  const nextMidnight = new Date("2026-12-23T05:00:00.000Z");
  assert.ok(!(nextMidnight < r.$lt));
});

test("the window is the account timezone's, not UTC's", () => {
  const r = range({ from: "2026-12-22", to: "2026-12-22" });
  // 01:00 UTC on the 22nd is still the evening of the 21st in New York, so a
  // conversation then must NOT be in "22 December".
  assert.ok(new Date("2026-12-22T01:00:00.000Z") < r.$gte);
});

test("from alone is open-ended, and so is to alone", () => {
  const onlyFrom = range({ from: "2026-12-22" });
  assert.ok(onlyFrom.$gte);
  assert.equal(onlyFrom.$lt, undefined);

  const onlyTo = range({ to: "2026-12-22" });
  assert.equal(onlyTo.$gte, undefined);
  assert.ok(onlyTo.$lt);
});

test("a range spans from the first day's start to the last day's end", () => {
  const r = range({ from: "2026-12-20", to: "2026-12-22" });
  assert.equal(r.$gte.toISOString(), "2026-12-20T05:00:00.000Z");
  assert.equal(r.$lt.toISOString(), "2026-12-23T05:00:00.000Z");
});

test("a summer day uses the summer offset", () => {
  // July is EDT (UTC-4), so the same calendar day is a different window.
  const r = range({ from: "2026-07-15", to: "2026-07-15" });
  assert.equal(r.$gte.toISOString(), "2026-07-15T04:00:00.000Z");
  assert.equal(r.$lt.toISOString(), "2026-07-16T04:00:00.000Z");
});

test("a day the clocks change is still one whole day", () => {
  // 8 March 2026, when EST becomes EDT: the day is 23 hours long. Adding 24
  // hours instead of moving to the next calendar day would overrun it.
  const r = range({ from: "2026-03-08", to: "2026-03-08" });
  assert.equal(r.$gte.toISOString(), "2026-03-08T05:00:00.000Z");
  assert.equal(r.$lt.toISOString(), "2026-03-09T04:00:00.000Z");
  assert.equal((r.$lt - r.$gte) / 3600000, 23);
});

test("another timezone gives another window", () => {
  const ny = buildDateRangeFilter({ from: "2026-12-22", to: "2026-12-22", timeZone: "America/New_York" });
  const la = buildDateRangeFilter({ from: "2026-12-22", to: "2026-12-22", timeZone: "America/Los_Angeles" });
  assert.notEqual(
    ny.filter.lastMessageAt.$gte.toISOString(),
    la.filter.lastMessageAt.$gte.toISOString()
  );
});

test("a bad date is refused rather than ignored", () => {
  for (const args of [
    { from: "22-12-2026" },
    { from: "2026-12" },
    { to: "yesterday" },
    { to: "2026/12/22" },
    { from: "' OR 1=1" },
  ]) {
    const out = buildDateRangeFilter({ timeZone: TZ, ...args });
    assert.equal(out.ok, false, JSON.stringify(args));
    assert.match(out.message, /date/);
  }
});

test("a date that looks right but cannot exist is refused", () => {
  // Date.UTC turns 31 February into 3 March rather than refusing it, so
  // without the round-trip check this would answer with the wrong day.
  for (const bad of ["2026-02-31", "2026-13-01", "2026-04-31", "2026-00-10", "2027-02-29"]) {
    assert.equal(buildDateRangeFilter({ from: bad, timeZone: TZ }).ok, false, bad);
    assert.equal(isRealDate(bad), false, bad);
  }
});

test("real dates pass the calendar check, leap day included", () => {
  for (const good of ["2026-12-22", "2026-01-01", "2026-12-31", "2028-02-29"]) {
    assert.equal(isRealDate(good), true, good);
  }
});

test("from after to is refused", () => {
  const out = buildDateRangeFilter({ from: "2026-12-22", to: "2026-12-20", timeZone: TZ });
  assert.equal(out.ok, false);
  assert.match(out.message, /after/);
});

test("from equal to to is a valid single day", () => {
  assert.equal(buildDateRangeFilter({ from: "2026-12-22", to: "2026-12-22", timeZone: TZ }).ok, true);
});

test("an unknown timezone falls back rather than throwing", () => {
  const out = buildDateRangeFilter({ from: "2026-12-22", timeZone: "Not/AZone" });
  assert.equal(out.ok, true);
  assert.ok(out.filter.lastMessageAt.$gte instanceof Date);
});

test("the field can be something other than lastMessageAt", () => {
  const out = buildDateRangeFilter({ from: "2026-12-22", timeZone: TZ, field: "createdAt" });
  assert.ok(out.filter.createdAt);
  assert.equal(out.filter.lastMessageAt, undefined);
});

test("nextCalendarDay rolls over months and years", () => {
  assert.equal(nextCalendarDay("2026-12-22"), "2026-12-23");
  assert.equal(nextCalendarDay("2026-12-31"), "2027-01-01");
  assert.equal(nextCalendarDay("2026-01-31"), "2026-02-01");
  assert.equal(nextCalendarDay("2028-02-28"), "2028-02-29"); // leap year
  assert.equal(nextCalendarDay("nonsense"), null);
});

test("isDateString only accepts the plain form", () => {
  assert.equal(isDateString("2026-12-22"), true);
  assert.equal(isDateString(" 2026-12-22 "), true);
  assert.equal(isDateString("2026-12-22T00:00:00Z"), false);
  assert.equal(isDateString(""), false);
  assert.equal(isDateString(null), false);
});
