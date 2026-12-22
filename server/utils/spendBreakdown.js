// spendBreakdown.js → P1: say what the Dashboard's "Other" Twilio spend is.
//
// The spend card shows texts, lookups and number rental as their own lines and
// lumps the rest into one "Other" figure. This names what is inside it, from
// the usage records the card already fetches — no extra call to Twilio.
//
// ---------------------------------------------------------------------------
// This was rewritten after the first version fell back to a single "Other" line
// against the real account. That version assumed Twilio nests categories by
// name, so "sms-outbound" sits inside "sms" and the money is counted once.
// Reading the live records showed the assumption is wrong in BOTH directions:
//
//   * "sms-messages-carrierfees" ($10.30) is NOT part of the "sms" rollup
//     ($20.14) — carrier fees are charged separately and really do belong in
//     "Other" — yet a prefix rule drops it as if it were already counted.
//   * "channels" ($31.94) and "bundle-sms-bucket" ($13.89) share no prefix
//     with the shown lines but overlap them heavily: they are alternative
//     views of the same spend, not extra charges.
//   * "a2p-registration-fees", "a2p-10dlc-registrationfees-monthly" and
//     "a2p-10dlc-registrationfees-campaigncharges" were each $1.50 — the same
//     $1.50 three times, under names that share no common prefix.
//
// So a category's name says nothing reliable about whether its money is
// already counted elsewhere. Instead of guessing, this names the charges we
// know are separate, and lets anything else fall into a remainder line. That
// is safe by construction: a sum can only exceed "Other" if two NAMED
// categories overlap each other, and everything unrecognised is still shown,
// just as "Everything else" rather than by name.

// Charges known to be billed on top of texts, lookups and number rental, and
// so to be genuinely inside "Other". Twilio's own `description` is preferred
// when present; `label` is the fallback.
export const OTHER_LINE_CATEGORIES = [
  { category: "sms-messages-carrierfees", label: "SMS carrier fees" },
  { category: "mms-messages-carrierfees", label: "MMS carrier fees" },
  { category: "a2p-registration-fees", label: "A2P 10DLC registration" },
  { category: "mms", label: "Picture messages (MMS)" },
  { category: "calls", label: "Calls" },
  { category: "recordings", label: "Recordings" },
  { category: "verify", label: "Verify" },
  { category: "shortcodes", label: "Short codes" },
];

// Over this, a named sum that exceeds "Other" is a real overlap rather than
// floating-point noise. Half a cent.
export const RECONCILE_TOLERANCE = 0.005;

// At most this many named lines; the rest roll into the remainder.
export const MAX_BREAKDOWN_LINES = 6;

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round = (n) => Math.round(n * 1e4) / 1e4;

// "a2p-registration-fees" → "A2p registration fees". Only reached when Twilio
// sends neither a description nor a category we have a label for.
export function prettifyCategory(category) {
  const slug = String(category || "").trim();
  if (!slug) return "Other";
  const words = slug.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!words) return "Other";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Usage records → { lines, rest } adding up to `other`, or null when there is
// nothing to say.
export function buildOtherBreakdown(
  records = [],
  { other = 0, categories = OTHER_LINE_CATEGORIES, limit = MAX_BREAKDOWN_LINES } = {},
) {
  const target = round(num(other));
  if (target <= 0) return null;

  const wanted = new Map(categories.map((c) => [String(c.category), c.label]));

  const named = [];
  for (const r of records) {
    const category = String(r?.category || "");
    if (!wanted.has(category)) continue;
    const price = num(r.price);
    if (price === 0) continue;
    named.push({
      category,
      label: String(r.description || "").trim() || wanted.get(category) || prettifyCategory(category),
      price: round(price),
      count: num(r.count),
    });
  }
  if (named.length === 0) return null;

  // Guard: with an allow-list this should not fire, but if two named
  // categories ever overlap, say nothing rather than double-count.
  const sum = round(named.reduce((s, l) => s + l.price, 0));
  if (sum - target > RECONCILE_TOLERANCE) return null;

  named.sort((a, b) => b.price - a.price);
  const lines = named.slice(0, Math.max(0, limit));

  const shown = round(lines.reduce((s, l) => s + l.price, 0));
  const rest = round(target - shown);

  return { lines, rest: Math.abs(rest) < RECONCILE_TOLERANCE ? 0 : rest };
}
