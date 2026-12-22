// spendBreakdown.js → P1: say what the Dashboard's "Other" Twilio spend is.
//
// The spend card shows texts, lookups and number rental as their own lines and
// lumps the rest into one "Other" figure. In November that was $46.10 of
// $159.00 (29%), which the card could not explain.
//
// "Other" is a subtraction, not a bucket: summarizeUsage() computes it as
// totalprice minus the lines it knows. The usage records it already has in
// hand carry every other category too, so the breakdown needs no extra call
// to Twilio — reading usage records is free either way.
//
// The hazard is that Twilio's categories overlap. "sms" is a rollup over
// "sms-outbound", "sms-outbound-longcode" and others, and "totalprice" is the
// grand total, so naively summing every category that isn't already a line
// would count the same money several times over. Two rules keep that from
// happening, and a third makes a mistake harmless:
//
//   1. Drop "totalprice" and anything inside a subtree already shown as a
//      line, so money counted once is never counted again.
//   2. Among what's left, drop any category that is an ancestor of another
//      one present, keeping the leaves.
//   3. Add a remainder line for whatever the leaves don't account for, so the
//      breakdown always adds up to "Other" exactly. If the leaves come to
//      MORE than "Other", the rules above missed an overlap: report nothing
//      and let the card fall back to the single "Other" line, rather than
//      show figures that double-count.

// Over this, a sum that exceeds "Other" is a real overlap rather than
// floating-point noise. Half a cent.
export const RECONCILE_TOLERANCE = 0.005;

// At most this many named lines; the rest roll into the remainder.
export const MAX_BREAKDOWN_LINES = 6;

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round = (n) => Math.round(n * 1e4) / 1e4;

// "a2p-registration-fees" → "A2p registration fees". Only used when Twilio
// gives no description of its own.
export function prettifyCategory(category) {
  const slug = String(category || "").trim();
  if (!slug) return "Other";
  const words = slug.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!words) return "Other";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Is `category` inside `ancestor`'s subtree? Twilio nests by name, so
// "sms-outbound" sits under "sms". Equal names count as inside.
export function isInSubtree(category, ancestor) {
  const c = String(category || "");
  const a = String(ancestor || "");
  if (!c || !a) return false;
  return c === a || c.startsWith(`${a}-`);
}

// Usage records → { lines, rest } that add up to `other`, or null when they
// cannot be made to add up safely.
export function buildOtherBreakdown(
  records = [],
  { other = 0, exclude = [], limit = MAX_BREAKDOWN_LINES } = {},
) {
  const target = round(num(other));
  if (target <= 0) return null;

  const skip = ["totalprice", ...exclude.map(String)];

  // Rule 1: not the grand total, and not inside a subtree already shown.
  const candidates = records.filter((r) => {
    const category = String(r?.category || "");
    if (!category) return false;
    if (skip.some((s) => isInSubtree(category, s))) return false;
    return num(r.price) !== 0;
  });
  if (candidates.length === 0) return null;

  // Rule 2: keep the leaves.
  const leaves = candidates.filter(
    (r) =>
      !candidates.some(
        (o) => o !== r && isInSubtree(String(o.category), String(r.category)) && String(o.category) !== String(r.category),
      ),
  );
  if (leaves.length === 0) return null;

  const sum = round(leaves.reduce((s, r) => s + num(r.price), 0));

  // Rule 3: a sum larger than "Other" means an overlap slipped through.
  if (sum - target > RECONCILE_TOLERANCE) return null;

  const sorted = [...leaves].sort((a, b) => num(b.price) - num(a.price));
  const shown = sorted.slice(0, Math.max(0, limit));

  const lines = shown.map((r) => ({
    category: String(r.category),
    label: String(r.description || "").trim() || prettifyCategory(r.category),
    price: round(num(r.price)),
    count: num(r.count),
  }));

  const named = round(lines.reduce((s, l) => s + l.price, 0));
  const rest = round(target - named);

  return { lines, rest: Math.abs(rest) < RECONCILE_TOLERANCE ? 0 : rest };
}
