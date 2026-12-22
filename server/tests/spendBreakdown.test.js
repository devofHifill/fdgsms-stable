// Run with: node --test "tests/*.test.js"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildOtherBreakdown,
  prettifyCategory,
  OTHER_LINE_CATEGORIES,
  MAX_BREAKDOWN_LINES,
  RECONCILE_TOLERANCE,
} from "../utils/spendBreakdown.js";
import { summarizeUsage } from "../services/twilioSpendService.js";

const rec = (category, price, count = "0", description = "") => ({
  category, price: String(price), count, description, priceUnit: "usd",
});

// Captured from the real account on 2026-12-22, which is what showed the first
// version's assumption to be wrong. Kept so a future change cannot quietly
// reintroduce the same mistake.
const LIVE = JSON.parse(readFileSync(new URL("./fixtures/twilioUsage.live.json", import.meta.url)));

// --- the real account -------------------------------------------------

test("the live records: every penny of Other is named", () => {
  const s = summarizeUsage(LIVE);
  assert.equal(s.total, 51.6388);
  assert.equal(s.other, 11.843);
  assert.deepEqual(
    s.otherBreakdown.lines.map((l) => [l.category, l.price]),
    [
      ["sms-messages-carrierfees", 10.301],
      ["a2p-registration-fees", 1.5],
      ["mms", 0.033],
      ["mms-messages-carrierfees", 0.009],
    ],
  );
  assert.equal(s.otherBreakdown.rest, 0, "nothing should be left unexplained");
  const shown =
    s.lines.reduce((t, l) => t + l.price, 0) +
    s.otherBreakdown.lines.reduce((t, l) => t + l.price, 0) +
    s.otherBreakdown.rest;
  assert.ok(Math.abs(shown - s.total) < RECONCILE_TOLERANCE, `card sums to ${shown}, total is ${s.total}`);
});

test("the live records: labels come from Twilio's own descriptions", () => {
  const s = summarizeUsage(LIVE);
  assert.deepEqual(s.otherBreakdown.lines.map((l) => l.label), [
    "SMS Carrier Fees",
    "Messaging A2P Registration Fees",
    "MMS",
    "MMS Carrier Fees",
  ]);
});

// --- the three traps that broke the first version ---------------------

test("carrier fees are counted, though the name looks like part of `sms`", () => {
  // The whole bug: "sms-messages-carrierfees" starts with "sms-" but is NOT
  // inside the sms rollup — it is charged on top, and is the largest single
  // thing in Other. A prefix rule dropped it.
  const b = buildOtherBreakdown(
    [rec("sms", 20.1358), rec("sms-outbound", 19.09), rec("sms-messages-carrierfees", 10.301)],
    { other: 10.301 },
  );
  assert.deepEqual(b.lines.map((l) => l.category), ["sms-messages-carrierfees"]);
  assert.equal(b.rest, 0);
});

test("`channels` and `bundle-sms-bucket` are never counted", () => {
  // Alternative views of spend already shown, sharing no prefix with it.
  // Counting them put the sum far over Other and killed the whole breakdown.
  const b = buildOtherBreakdown(
    [rec("channels", 31.9368), rec("bundle-sms-bucket", 13.8942), rec("mms", 0.033)],
    { other: 0.033 },
  );
  assert.deepEqual(b.lines.map((l) => l.category), ["mms"]);
  assert.equal(b.rest, 0);
});

test("the A2P fee is counted once, not once per alias", () => {
  // These three were each $1.50 on the live account: the same $1.50 under
  // names that share no common prefix.
  const b = buildOtherBreakdown(
    [
      rec("a2p-registration-fees", 1.5),
      rec("a2p-10dlc-registrationfees-monthly", 1.5),
      rec("a2p-10dlc-registrationfees-campaigncharges", 1.5),
    ],
    { other: 1.5 },
  );
  assert.deepEqual(b.lines.map((l) => [l.category, l.price]), [["a2p-registration-fees", 1.5]]);
  assert.equal(b.rest, 0);
});

// --- labels -----------------------------------------------------------

test("our own label is used when Twilio sends no description", () => {
  const b = buildOtherBreakdown([rec("sms-messages-carrierfees", 10)], { other: 10 });
  assert.equal(b.lines[0].label, "SMS carrier fees");
});

test("a whitespace-only description falls back to our label", () => {
  const b = buildOtherBreakdown([rec("calls", 5, "0", "   ")], { other: 5 });
  assert.equal(b.lines[0].label, "Calls");
});

test("a slug is made readable as a last resort", () => {
  assert.equal(prettifyCategory("a2p-registration-fees"), "A2p registration fees");
  assert.equal(prettifyCategory("carrier_fees"), "Carrier fees");
  assert.equal(prettifyCategory(""), "Other");
  assert.equal(prettifyCategory(null), "Other");
  const b = buildOtherBreakdown([rec("surprise-fee", 5)], {
    other: 5,
    categories: [{ category: "surprise-fee" }],
  });
  assert.equal(b.lines[0].label, "Surprise fee");
});

// --- the remainder ----------------------------------------------------

test("an unrecognised charge shows as a remainder, not as a wrong line", () => {
  // Something new in Other that we have no name for: the figures still add up.
  const b = buildOtherBreakdown([rec("calls", 4), rec("brand-new-twilio-fee", 6)], { other: 10 });
  assert.deepEqual(b.lines.map((l) => l.category), ["calls"]);
  assert.equal(b.rest, 6, "the unknown 6 must still be shown, as Everything else");
});

test("only the biggest few are named; the tail becomes the remainder", () => {
  const cats = OTHER_LINE_CATEGORIES.slice(0, MAX_BREAKDOWN_LINES + 2);
  const recs = cats.map((c, i) => rec(c.category, i + 1));
  const other = recs.reduce((t, r) => t + Number(r.price), 0);
  const b = buildOtherBreakdown(recs, { other });
  assert.equal(b.lines.length, MAX_BREAKDOWN_LINES);
  const named = b.lines.reduce((t, l) => t + l.price, 0);
  assert.ok(Math.abs(named + b.rest - other) < RECONCILE_TOLERANCE);
  assert.ok(b.rest > 0);
});

test("biggest first", () => {
  const b = buildOtherBreakdown(
    [rec("mms", 1), rec("calls", 30), rec("recordings", 10)],
    { other: 41 },
  );
  assert.deepEqual(b.lines.map((l) => l.category), ["calls", "recordings", "mms"]);
});

// --- the guard --------------------------------------------------------

test("named lines that exceed Other report nothing rather than double-count", () => {
  const b = buildOtherBreakdown([rec("calls", 40), rec("mms", 40)], { other: 46.1 });
  assert.equal(b, null);
});

test("a fraction of a cent over is rounding, not an overlap", () => {
  const b = buildOtherBreakdown([rec("calls", 46.102)], { other: 46.1 });
  assert.ok(b, "should still reconcile");
  assert.equal(b.rest, 0);
});

// --- nothing to say ---------------------------------------------------

test("no Other, nothing to break down", () => {
  assert.equal(buildOtherBreakdown([rec("calls", 2)], { other: 0 }), null);
  assert.equal(buildOtherBreakdown([rec("calls", 2)], { other: -5 }), null);
});

test("no records, or none we can name", () => {
  assert.equal(buildOtherBreakdown([], { other: 11.8 }), null);
  assert.equal(buildOtherBreakdown([rec("channels", 31.9)], { other: 11.8 }), null);
  assert.equal(buildOtherBreakdown([rec("calls", 0)], { other: 11.8 }), null);
});

test("junk prices are not read as money", () => {
  // Number(null) and Number("") are both 0 — they must not become lines.
  assert.equal(buildOtherBreakdown([{ category: "calls", price: null }], { other: 11.8 }), null);
  assert.equal(buildOtherBreakdown([{ category: "calls", price: "" }], { other: 11.8 }), null);
  const b = buildOtherBreakdown([rec("calls", "abc"), rec("mms", 5)], { other: 11.8 });
  assert.deepEqual(b.lines.map((l) => l.category), ["mms"]);
});

test("a credit does not break the sum", () => {
  const b = buildOtherBreakdown([rec("calls", 50), rec("mms", -10)], { other: 40 });
  assert.deepEqual(b.lines.map((l) => [l.category, l.price]), [["calls", 50], ["mms", -10]]);
  assert.equal(b.rest, 0);
});

test("the card still works when there is nothing to name", () => {
  const s = summarizeUsage([
    rec("totalprice", 12.5), rec("sms", 8.3, "1000"),
    rec("lookups", 1.2, "120"), rec("phonenumbers", 1.15, "1"),
  ]);
  assert.equal(s.other, 1.85);
  assert.equal(s.otherBreakdown, null);
});
