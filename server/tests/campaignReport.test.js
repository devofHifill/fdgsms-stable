// Run with: node --test "tests/*.test.js"
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  windowHours,
  dayKey,
  lastDayKeys,
  nthSendingDay,
  lastStepAfter,
  estimateFinish,
  buildPerDay,
  REPORT_OUTCOMES,
} from "../utils/campaignReport.js";
import { parseTwilioPrice } from "../services/messagePriceService.js";

const NY = "America/New_York";
// Friday 27 Nov 2026, 15:00 New York.
const NOW = new Date("2026-11-27T20:00:00Z");

test("window hours: normal, wrapping and always-open windows", () => {
  assert.equal(windowHours({ startHour: 9, endHour: 21 }), 12);
  assert.equal(windowHours({ startHour: 20, endHour: 6 }), 10);
  assert.equal(windowHours({ startHour: 0, endHour: 0 }), 24);
});

test("day keys are read in the account timezone", () => {
  assert.equal(dayKey(new Date("2026-11-28T03:00:00Z"), NY), "2026-11-27");
  assert.equal(dayKey(new Date("2026-11-28T03:00:00Z"), "UTC"), "2026-11-28");
  const keys = lastDayKeys(NOW, 3, NY);
  assert.deepEqual(keys, ["2026-11-25", "2026-11-26", "2026-11-27"]);
});

test("nth sending day skips days the campaign doesn't send", () => {
  // Weekdays only; today is Friday → 1st = today, 2nd = Monday.
  const weekdays = [1, 2, 3, 4, 5];
  assert.equal(dayKey(nthSendingDay(NOW, 1, weekdays, NY), NY), "2026-11-27");
  assert.equal(dayKey(nthSendingDay(NOW, 2, weekdays, NY), NY), "2026-11-30");
  assert.equal(dayKey(nthSendingDay(NOW, 6, weekdays, NY), NY), "2026-12-04");
});

test("last step time adds delays and respects fixed-date steps", () => {
  const steps = [
    { stepNumber: 1 },
    { stepNumber: 2, delayHours: 24 },
    { stepNumber: 3, start: { type: "fixedAt", at: new Date("2026-12-10T14:00:00Z"), minWaitHours: 48 } },
  ];
  assert.equal(lastStepAfter(NOW, steps).toISOString(), "2026-12-10T14:00:00.000Z");
  // If the contact's step 2 is later than the fixed date, the minimum wait wins.
  const late = new Date("2026-12-12T00:00:00Z");
  assert.equal(lastStepAfter(late, steps).toISOString(), "2026-12-15T00:00:00.000Z");
});

test("estimate uses the target, capped by what the gap allows", () => {
  const e = estimateFinish({ now: NOW, notStarted: 250, target: 100, capacityPerDay: 1440, timeZone: NY, steps: [{ stepNumber: 1 }] });
  assert.equal(e.status, "estimated");
  assert.equal(e.basis, "target");
  assert.equal(e.sendingDaysNeeded, 3);
  assert.equal(dayKey(e.step1DoneAt, NY), "2026-11-29");

  const capped = estimateFinish({ now: NOW, notStarted: 250, target: 100, capacityPerDay: 50, timeZone: NY });
  assert.equal(capped.basis, "target_capped_by_gap");
  assert.equal(capped.sendingDaysNeeded, 5);
});

test("estimate falls back to the recent pace, then to the gap", () => {
  assert.equal(estimateFinish({ now: NOW, notStarted: 40, recentPerDay: 20, capacityPerDay: 1000, timeZone: NY }).basis, "recent");
  assert.equal(estimateFinish({ now: NOW, notStarted: 40, capacityPerDay: 1000, timeZone: NY }).basis, "gap");
  assert.equal(estimateFinish({ now: NOW, notStarted: 40, timeZone: NY }).status, "unknown");
});

test("an end rule before the estimate caps it and counts who won't start", () => {
  const e = estimateFinish({
    now: NOW, notStarted: 1000, target: 100, capacityPerDay: 2000, timeZone: NY,
    endsAt: new Date(NOW.getTime() + 3 * 864e5),
  });
  assert.equal(e.cappedByEnd, true);
  assert.equal(e.wontStart, 700);
});

test("stopped, completed, paused and follow-ups-only states", () => {
  assert.equal(estimateFinish({ state: "stopped", notStarted: 5 }).status, "stopped");
  assert.equal(estimateFinish({ state: "completed" }).status, "completed");
  assert.equal(estimateFinish({ notStarted: 0, inProgress: 0 }).status, "done");
  assert.equal(estimateFinish({ now: NOW, notStarted: 0, inProgress: 3 }).status, "followUpsOnly");
  assert.equal(estimateFinish({ now: NOW, isActive: false, notStarted: 10, target: 5, timeZone: NY }).status, "paused");
});

test("Twilio prices are stored as positive amounts", () => {
  assert.equal(parseTwilioPrice("-0.00830"), 0.0083);
  assert.equal(parseTwilioPrice(null), null);
  assert.equal(parseTwilioPrice(""), null);
  assert.equal(parseTwilioPrice("abc"), null);
});

// ---- P15: delivered per step in the "Per day" table

const DAYS = ["2026-12-20", "2026-12-21", "2026-12-22"];
const row = (day, outcome, step, count, cost = 0) => ({
  _id: { day, outcome, step },
  count,
  cost,
});

test("per day: every day in the range is present, empty ones as zero", () => {
  const perDay = buildPerDay({ dayKeys: DAYS, rows: [], stepNumbers: [1, 2], firstStep: 1 });
  assert.deepEqual(perDay.map((d) => d.day), DAYS);
  for (const d of perDay) {
    assert.equal(d.sent, 0);
    assert.deepEqual(d.deliveredByStep, { 1: 0, 2: 0 });
  }
});

test("per day: delivered is broken out for every step, not just the first", () => {
  const perDay = buildPerDay({
    dayKeys: DAYS,
    rows: [
      row("2026-12-21", "delivered", 1, 5),
      row("2026-12-21", "delivered", 2, 3),
      row("2026-12-21", "delivered", 3, 1),
    ],
    stepNumbers: [1, 2, 3],
    firstStep: 1,
  });
  const d = perDay.find((x) => x.day === "2026-12-21");
  assert.deepEqual(d.deliveredByStep, { 1: 5, 2: 3, 3: 1 });
  assert.equal(d.delivered, 9);
  assert.equal(d.sent, 9);
});

test("per day: totals are the same as grouping by day alone", () => {
  // Adding the step to the group key splits each day into more rows; the day
  // columns must still add up to what they were before.
  const rows = [
    row("2026-12-20", "delivered", 1, 4, 0.08),
    row("2026-12-20", "delivered", 2, 2, 0.04),
    row("2026-12-20", "undelivered", 1, 1, 0.02),
    row("2026-12-20", "waiting", 2, 3, 0.06),
    row("2026-12-20", "noReport", 1, 2, 0.04),
  ];
  const [d] = buildPerDay({ dayKeys: ["2026-12-20"], rows, stepNumbers: [1, 2], firstStep: 1 });
  assert.equal(d.sent, 12);
  assert.equal(d.delivered, 6);
  assert.equal(d.undelivered, 1);
  assert.equal(d.waiting, 3);
  assert.equal(d.noReport, 2);
  assert.ok(Math.abs(d.cost - 0.24) < 1e-9);
});

test("per day: only delivered texts count towards a step's column", () => {
  const perDay = buildPerDay({
    dayKeys: ["2026-12-20"],
    rows: [
      row("2026-12-20", "undelivered", 2, 7),
      row("2026-12-20", "waiting", 2, 4),
      row("2026-12-20", "noReport", 2, 2),
      row("2026-12-20", "delivered", 2, 1),
    ],
    stepNumbers: [1, 2],
    firstStep: 1,
  });
  assert.deepEqual(perDay[0].deliveredByStep, { 1: 0, 2: 1 });
});

test("per day: step1Delivered follows the campaign's first step, not the number 1", () => {
  // A campaign whose steps start at 2 (step 1 removed) still has a first step.
  const perDay = buildPerDay({
    dayKeys: ["2026-12-20"],
    rows: [row("2026-12-20", "delivered", 2, 6), row("2026-12-20", "delivered", 3, 2)],
    stepNumbers: [2, 3],
    firstStep: 2,
  });
  assert.equal(perDay[0].step1Delivered, 6);
});

test("per day: a step with texts but no longer on the campaign still shows", () => {
  // stepNumbers comes from the report's step rows, which include orphans; even
  // if one were missed, its deliveries must not vanish.
  const perDay = buildPerDay({
    dayKeys: ["2026-12-20"],
    rows: [row("2026-12-20", "delivered", 9, 3)],
    stepNumbers: [1],
    firstStep: 1,
  });
  assert.deepEqual(perDay[0].deliveredByStep, { 1: 0, 9: 3 });
  assert.equal(perDay[0].delivered, 3);
});

test("per day: days outside the range are ignored", () => {
  const perDay = buildPerDay({
    dayKeys: DAYS,
    rows: [row("2020-01-01", "delivered", 1, 99)],
    stepNumbers: [1],
    firstStep: 1,
  });
  assert.equal(perDay.reduce((n, d) => n + d.sent, 0), 0);
});

test("per day: an outcome the pipeline does not produce is not added as a column", () => {
  const perDay = buildPerDay({
    dayKeys: ["2026-12-20"],
    rows: [row("2026-12-20", "surprise", 1, 5)],
    stepNumbers: [1],
    firstStep: 1,
  });
  const d = perDay[0];
  assert.equal(d.sent, 5); // still counted as sent
  assert.equal(d.surprise, undefined);
  for (const key of REPORT_OUTCOMES) assert.equal(d[key], 0, key);
});
