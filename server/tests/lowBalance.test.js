import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assessBalance,
  parseBalancePayload,
  formatMoney,
  DEFAULT_LOW_BALANCE_THRESHOLD,
} from "../utils/lowBalance.js";

const ok = (balance, currency = "USD") => ({ ok: true, balance, currency });

test("plenty of money does nothing", () => {
  assert.deepEqual(assessBalance({ read: ok(50), threshold: 5 }), { pause: false });
});

test("below the limit pauses", () => {
  const out = assessBalance({ read: ok(4.2), threshold: 5 });
  assert.equal(out.pause, true);
  assert.match(out.reason, /\$4\.20/);
  assert.match(out.reason, /\$5\.00/);
});

test("exactly at the limit pauses", () => {
  // "under the limit" would let an account sit at exactly $5 and keep
  // sending until it tipped below mid-campaign.
  assert.equal(assessBalance({ read: ok(5), threshold: 5 }).pause, true);
});

test("a penny above the limit does not", () => {
  assert.equal(assessBalance({ read: ok(5.01), threshold: 5 }).pause, false);
});

test("a negative balance pauses", () => {
  const out = assessBalance({ read: ok(-1.5), threshold: 5 });
  assert.equal(out.pause, true);
  assert.match(out.reason, /-\$1\.50|\$-1\.50/);
});

test("A BALANCE THAT CANNOT BE READ PAUSES NOTHING", () => {
  // The important one. Twilio being unreachable must not turn into every
  // campaign on the platform stopping.
  for (const read of [
    { ok: false, message: "network down" },
    { ok: false },
    null,
    undefined,
    {},
    { ok: true, balance: "not a number" },
    { ok: true, balance: null },
    { ok: true },
  ]) {
    const out = assessBalance({ read, threshold: 5 });
    assert.equal(out.pause, false, JSON.stringify(read));
    assert.equal(out.skipped, "unreadable", JSON.stringify(read));
  }
});

test("switched off pauses nothing, however low the balance", () => {
  const out = assessBalance({ enabled: false, read: ok(0), threshold: 5 });
  assert.equal(out.pause, false);
  assert.equal(out.skipped, "disabled");
});

test("a nonsense threshold pauses nothing", () => {
  // Better to do nothing than to pause everything on a bad setting.
  for (const threshold of [NaN, -1, "abc", Infinity, "", true]) {
    const out = assessBalance({ read: ok(1), threshold });
    assert.equal(out.pause, false, String(threshold));
    assert.equal(out.skipped, "bad-threshold", String(threshold));
  }
});

test("an absent threshold falls back to the default, null included", () => {
  // null is "not set", not 0 — reading it as 0 would mean the guard only
  // fired on a completely empty account.
  for (const threshold of [undefined, null]) {
    assert.equal(assessBalance({ read: ok(4), threshold }).pause, true, String(threshold));
    assert.equal(assessBalance({ read: ok(6), threshold }).pause, false, String(threshold));
  }
});

test("a threshold of zero is honoured, not treated as unset", () => {
  // Zero means "only when the account is actually empty".
  assert.equal(assessBalance({ read: ok(0.5), threshold: 0 }).pause, false);
  assert.equal(assessBalance({ read: ok(0), threshold: 0 }).pause, true);
});

test("the default threshold is used when none is given", () => {
  assert.equal(DEFAULT_LOW_BALANCE_THRESHOLD, 5);
  assert.equal(assessBalance({ read: ok(4) }).pause, true);
  assert.equal(assessBalance({ read: ok(6) }).pause, false);
});

test("the message uses the account's own currency", () => {
  // Saying "$" when the account bills in euros misreports the number the
  // user has to act on.
  const out = assessBalance({ read: ok(3, "EUR"), threshold: 5 });
  assert.match(out.reason, /3\.00 EUR/);
  assert.ok(!out.reason.includes("$"));
});

test("money formats per currency", () => {
  assert.equal(formatMoney(4.5, "USD"), "$4.50");
  assert.equal(formatMoney(4.5, "usd"), "$4.50");
  assert.equal(formatMoney(4.5, "EUR"), "4.50 EUR");
  assert.equal(formatMoney(4.5, ""), "4.50");
  assert.equal(formatMoney("nope", "USD"), "$0.00");
});

test("the reason tells the user what to do", () => {
  const out = assessBalance({ read: ok(1), threshold: 5 });
  assert.match(out.reason, /top up/i);
  assert.match(out.reason, /resume/i);
});

test("Twilio's string balance is parsed", () => {
  // The API returns balance as a string, not a number.
  assert.deepEqual(parseBalancePayload({ balance: "12.34", currency: "USD" }), {
    ok: true,
    balance: 12.34,
    currency: "USD",
  });
});

test("a missing or unparseable balance is unreadable, never zero", () => {
  // Treating it as 0 would pause everything the first time Twilio hiccups.
  for (const payload of [null, undefined, {}, { balance: "" }, { balance: "abc" }, "nope"]) {
    assert.equal(parseBalancePayload(payload).ok, false, JSON.stringify(payload));
  }
});

test("a zero balance from Twilio is read as zero, not as a failure", () => {
  const out = parseBalancePayload({ balance: "0.00", currency: "USD" });
  assert.equal(out.ok, true);
  assert.equal(out.balance, 0);
  assert.equal(assessBalance({ read: out, threshold: 5 }).pause, true);
});
