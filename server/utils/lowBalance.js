// lowBalance.js -> should campaigns stop because the Twilio account is low?
//
// The decision is kept away from the Twilio call and the database writes so
// it can be tested directly. The one rule that matters more than the
// threshold: a balance we could not read is NOT a low balance. Twilio being
// unreachable for a minute must never pause every campaign on the platform —
// that would turn a blip at their end into an outage at ours.

export const DEFAULT_LOW_BALANCE_THRESHOLD = 5;

// Number(null), Number("") and Number(" ") are all 0, which for a money
// guard means "the account is empty" — so a missing balance would pause
// every campaign. Anything that is not plainly a number is null here.
export function toFiniteNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// { pause: boolean, reason?: string, skipped?: string }
export function assessBalance({
  enabled = true,
  read,
  threshold = DEFAULT_LOW_BALANCE_THRESHOLD,
} = {}) {
  if (!enabled) return { pause: false, skipped: "disabled" };

  if (!read || read.ok !== true) {
    return { pause: false, skipped: "unreadable" };
  }

  const balance = toFiniteNumber(read.balance);
  if (balance === null) {
    return { pause: false, skipped: "unreadable" };
  }

  // An absent threshold falls back to the default; a present but nonsensical
  // one does nothing, rather than being reinterpreted as 0 (= pause only when
  // empty) or as the default (= pause at a limit nobody set).
  const limit =
    threshold === undefined || threshold === null
      ? DEFAULT_LOW_BALANCE_THRESHOLD
      : toFiniteNumber(threshold);
  if (limit === null || limit < 0) {
    return { pause: false, skipped: "bad-threshold" };
  }

  if (balance > limit) return { pause: false };

  // The currency is whatever the Twilio account is in; saying "$" when the
  // account bills in euros would misreport the number the user has to act on.
  const money = formatMoney(balance, read.currency);
  const limitText = formatMoney(limit, read.currency);

  return {
    pause: true,
    reason:
      `Paused automatically: the Twilio balance is ${money}, ` +
      `at or below the ${limitText} limit. Top up, then resume.`,
  };
}

export function formatMoney(amount, currency) {
  const n = toFiniteNumber(amount);
  const value = n === null ? "0.00" : n.toFixed(2);
  const code = String(currency || "").trim().toUpperCase();
  if (code === "USD") return `$${value}`;
  return code ? `${value} ${code}` : value;
}

// Twilio reports the balance as a string. A missing or unparseable value is
// an unreadable balance, not zero — zero would pause everything.
export function parseBalancePayload(payload) {
  if (!payload || typeof payload !== "object") {
    return { ok: false, message: "No balance returned" };
  }
  const balance = toFiniteNumber(payload.balance);
  if (balance === null) {
    return { ok: false, message: "Balance was not a number" };
  }
  return { ok: true, balance, currency: payload.currency || "" };
}
