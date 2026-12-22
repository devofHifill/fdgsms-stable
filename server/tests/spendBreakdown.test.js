// Run with: node --test "tests/*.test.js"
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildOtherBreakdown,
  isInSubtree,
  prettifyCategory,
  MAX_BREAKDOWN_LINES,
  RECONCILE_TOLERANCE,
} from "../utils/spendBreakdown.js";
import { summarizeUsage, SPEND_LINES } from "../services/twilioSpendService.js";

const rec = (category, price, count = "0", description = "") => ({
  category, price, count, description, priceUnit: "usd",
});
const exclude = SPEND_LINES.flatMap((l) => l.categories);

// --- the subtree rule -------------------------------------------------

test("a category is inside its own subtree and its parent's", () => {
  assert.equal(isInSubtree("sms", "sms"), true);
  assert.equal(isInSubtree("sms-outbound", "sms"), true);
  assert.equal(isInSubtree("sms-outbound-longcode", "sms"), true);
});

test("a lookalike prefix is not a subtree", () => {
  // "smsfoo" starts with "sms" but is not "sms-..." — it must not be dropped.
  assert.equal(isInSubtree("smsfoo", "sms"), false);
  assert.equal(isInSubtree("sms", "sms-outbound"), false);
  assert.equal(isInSubtree("", "sms"), false);
  assert.equal(isInSubtree("sms", ""), false);
});

// --- labels -----------------------------------------------------------

test("a slug becomes readable when Twilio gives no description", () => {
  assert.equal(prettifyCategory("a2p-registration-fees"), "A2p registration fees");
  assert.equal(prettifyCategory("carrier_fees"), "Carrier fees");
  assert.equal(prettifyCategory(""), "Other");
  assert.equal(prettifyCategory(null), "Other");
});

test("Twilio's own description wins over the slug", () => {
  const b = buildOtherBreakdown(
    [rec("carrier-fees", 40, "0", "Carrier Fees")],
    { other: 40, exclude },
  );
  assert.equal(b.lines[0].label, "Carrier Fees");
});

test("a blank or whitespace description falls back to the slug", () => {
  const b = buildOtherBreakdown([rec("carrier-fees", 40, "0", "   ")], { other: 40, exclude });
  assert.equal(b.lines[0].label, "Carrier fees");
});

// --- the real case ----------------------------------------------------

test("November's $46.10 of Other is named and adds up", () => {
  const records = [
    rec("totalprice", 159.0),
    rec("sms", 100.0, "12000"),
    rec("sms-outbound", 95.0, "11000"), // inside "sms": must not appear
    rec("lookups", 9.9, "990"),
    rec("phonenumbers", 3.0, "2"),
    rec("carrier-fees", 40.0, "12000", "Carrier Fees"),
    rec("a2p-registration-fees", 6.1, "1", "A2P 10DLC Registration Fees"),
  ];
  const s = summarizeUsage(records);
  assert.equal(s.other, 46.1);
  assert.deepEqual(
    s.otherBreakdown.lines.map((l) => [l.category, l.price]),
    [["carrier-fees", 40], ["a2p-registration-fees", 6.1]],
  );
  assert.equal(s.otherBreakdown.rest, 0);
  // The whole card adds up: lines + named + rest === total.
  const shown =
    s.lines.reduce((t, l) => t + l.price, 0) +
    s.otherBreakdown.lines.reduce((t, l) => t + l.price, 0) +
    s.otherBreakdown.rest;
  assert.ok(Math.abs(shown - s.total) < RECONCILE_TOLERANCE);
});

test("biggest first", () => {
  const b = buildOtherBreakdown(
    [rec("small", 1), rec("big", 30), rec("middling", 10)],
    { other: 41, exclude },
  );
  assert.deepEqual(b.lines.map((l) => l.category), ["big", "middling", "small"]);
});

// --- not counting the same money twice --------------------------------

test("categories already shown as lines are left out, with their subtrees", () => {
  const b = buildOtherBreakdown(
    [rec("sms", 100), rec("sms-outbound", 95), rec("lookups", 9.9), rec("phonenumbers", 3), rec("calls", 2)],
    { other: 2, exclude },
  );
  assert.deepEqual(b.lines.map((l) => l.category), ["calls"]);
});

test("the grand total is never a line", () => {
  const b = buildOtherBreakdown([rec("totalprice", 159), rec("calls", 2)], { other: 2, exclude });
  assert.deepEqual(b.lines.map((l) => l.category), ["calls"]);
});

test("a parent inside Other gives way to its children", () => {
  // "mms" and its two details all appear; only the details should be listed.
  const b = buildOtherBreakdown(
    [rec("mms", 10), rec("mms-outbound", 7), rec("mms-inbound", 3)],
    { other: 10, exclude },
  );
  assert.deepEqual(b.lines.map((l) => l.category).sort(), ["mms-inbound", "mms-outbound"]);
  assert.equal(b.rest, 0);
});

test("overlap that slips through reports nothing rather than double-counting", () => {
  // Two unrelated categories that between them exceed Other: something is
  // being counted twice, so the card must fall back to one "Other" line.
  const b = buildOtherBreakdown([rec("calls", 40), rec("mms", 40)], { other: 46.1, exclude });
  assert.equal(b, null);
});

// --- the remainder ----------------------------------------------------

test("what the named lines miss becomes a remainder, so it still adds up", () => {
  const b = buildOtherBreakdown([rec("calls", 30)], { other: 46.1, exclude });
  assert.equal(b.lines.length, 1);
  assert.equal(b.rest, 16.1);
});

test("only the biggest few are named; the tail becomes the remainder", () => {
  const many = Array.from({ length: MAX_BREAKDOWN_LINES + 3 }, (_, i) => rec(`cat${i}`, i + 1));
  const other = many.reduce((t, r) => t + Number(r.price), 0);
  const b = buildOtherBreakdown(many, { other, exclude });
  assert.equal(b.lines.length, MAX_BREAKDOWN_LINES);
  const named = b.lines.reduce((t, l) => t + l.price, 0);
  assert.ok(Math.abs(named + b.rest - other) < RECONCILE_TOLERANCE);
  assert.ok(b.rest > 0);
});

test("a sum a hair over Other is treated as rounding, not overlap", () => {
  const b = buildOtherBreakdown([rec("calls", 46.102)], { other: 46.1, exclude });
  assert.ok(b, "a fraction of a cent over should still reconcile");
  assert.equal(b.rest, 0);
});

// --- nothing to say ---------------------------------------------------

test("no Other, nothing to break down", () => {
  assert.equal(buildOtherBreakdown([rec("calls", 2)], { other: 0, exclude }), null);
  assert.equal(buildOtherBreakdown([rec("calls", 2)], { other: -5, exclude }), null);
});

test("no records, or only zero-priced ones", () => {
  assert.equal(buildOtherBreakdown([], { other: 46.1, exclude }), null);
  assert.equal(buildOtherBreakdown([rec("calls", 0), rec("mms", "0.00")], { other: 46.1, exclude }), null);
  assert.equal(buildOtherBreakdown([rec("", 5)], { other: 46.1, exclude }), null);
});

test("junk prices are not read as money", () => {
  // Number("") and Number(null) are both 0 — they must not become lines.
  assert.equal(buildOtherBreakdown([rec("calls", null), rec("mms", "")], { other: 46.1, exclude }), null);
  const b = buildOtherBreakdown([rec("calls", "abc"), rec("mms", 5)], { other: 46.1, exclude });
  assert.deepEqual(b.lines.map((l) => l.category), ["mms"]);
});

test("the existing card keeps working when there is no breakdown", () => {
  // Same records as the original test: Other is 1.85 with nothing to name it.
  const s = summarizeUsage([
    rec("totalprice", 12.5), rec("sms", 8.3, "1000"), rec("sms-outbound", 7.9, "950"),
    rec("lookups", 1.2, "120"), rec("phonenumbers", 1.15, "1"), rec("calls", 0.0),
  ]);
  assert.equal(s.other, 1.85);
  assert.equal(s.otherBreakdown, null);
});

test("a credit inside Other does not break the sum", () => {
  const b = buildOtherBreakdown([rec("calls", 50), rec("credits", -10)], { other: 40, exclude });
  assert.deepEqual(b.lines.map((l) => [l.category, l.price]), [["calls", 50], ["credits", -10]]);
  assert.equal(b.rest, 0);
});
