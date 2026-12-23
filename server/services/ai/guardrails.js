// guardrails.js → pure decision helpers for the AI reply worker.
//
// No DB / SDK, so they're easy to unit test. The worker uses these to decide
// whether a generated reply is sent or held as a draft, and to keep the text
// within SMS limits.

// Decide what to do with a generated reply given the reply mode + AI signals.
// Returns "sent" | "draft" | "escalated".
export function decideOutcome({
  replyMode,
  escalate,
  confidence,
  minConfidenceToSend = 0.6,
}) {
  // The model (or a guard) asked for a human — never auto-send.
  if (escalate) return "escalated";

  switch (replyMode) {
    case "auto":
      return "sent";
    case "hybrid":
      return Number(confidence) >= Number(minConfidenceToSend) ? "sent" : "draft";
    case "draft":
    default:
      // draft (and any unexpected mode) → hold for human approval.
      return "draft";
  }
}

const escapeForRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalizeForMatch = (s) =>
  String(s || "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();

// First escalation keyword found in any of the texts, or "" when there is none.
// Matches whole words or phrases in any letter case, plus simple endings
// ("refund" also finds "refunds" and "refunded"), but not parts of other words
// ("sue" does not find "issue").
export function findEscalationKeyword(texts, keywords) {
  const haystacks = (Array.isArray(texts) ? texts : [texts]).map(normalizeForMatch);
  for (const raw of keywords || []) {
    const keyword = normalizeForMatch(raw);
    if (!keyword) continue;
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeForRegex(keyword)}(?:'?s|es|d|ed|ing)?(?![\\p{L}\\p{N}])`,
      "iu"
    );
    if (haystacks.some((text) => pattern.test(text))) return keyword;
  }
  return "";
}

// When a person last stepped in: a manual text or approved draft, or taking
// over / releasing the conversation. null = never.
export function lastHumanActionAt({ lastHumanTextAt, humanTakeover } = {}) {
  const times = [lastHumanTextAt, humanTakeover?.claimedAt, humanTakeover?.releasedAt]
    .filter(Boolean)
    .map((d) => new Date(d).getTime());
  return times.length ? new Date(Math.max(...times)) : null;
}

// Has this conversation used up its AI replies, and if so what happens now?
// volume: { sinceHuman, today, fallbackSinceHuman, fallbackToday } — AI texts
// sent, and how many of them were the fallback message.
// Returns { action: "none" | "escalate" | "fallback" | "silent", reason }.
//
// The fallback goes out once per limit reached, as one text beyond the limit.
// After that the conversation waits for a human, so it can never loop.
export function decideCapAction({ volume, volumeLimits, fallbackMessage }) {
  const overHuman = volume.sinceHuman >= (Number(volumeLimits?.maxRepliesWithoutHuman) || 5);
  const overDay = volume.today >= (Number(volumeLimits?.maxPerConversationPerDay) || 10);
  if (!overHuman && !overDay) return { action: "none", reason: "" };

  const reason = overHuman ? "cap_replies_without_human" : "cap_per_conversation_per_day";
  const onCapHit = volumeLimits?.onCapHit;

  if (onCapHit === "silent") return { action: "silent", reason };
  if (onCapHit === "fallback") {
    const alreadySent =
      (overHuman && volume.fallbackSinceHuman > 0) || (overDay && volume.fallbackToday > 0);
    if (!alreadySent && String(fallbackMessage || "").trim()) {
      return { action: "fallback", reason };
    }
  }
  return { action: "escalate", reason };
}

// The longest reply the format settings allow.
export function maxReplyLength(messageFormat = {}) {
  const maxChars = Number(messageFormat.maxChars) || 160;
  const maxSegments = Number(messageFormat.maxSegments) || 1;
  return Math.max(maxChars * maxSegments, 1);
}

// Too long, and the settings ask for a shorter rewrite instead of a cut.
export function needsShorterReply(text, messageFormat = {}) {
  return (
    messageFormat.onTooLong !== "truncate" &&
    enforceMessageFormat(text, messageFormat).truncated
  );
}

// Normalize + cap an SMS body. When stripNonGsm is set, smart punctuation is
// folded to GSM-7 equivalents and emoji/pictographs are removed so the message
// doesn't silently become a costly multi-segment UCS-2 SMS.
export function enforceMessageFormat(text, messageFormat = {}) {
  let out = String(text || "");

  if (messageFormat.stripNonGsm) {
    out = out
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, "-")
      .replace(/…/g, "...")
      .replace(/\p{Extended_Pictographic}/gu, "");
  }

  out = out.replace(/[ \t]+/g, " ").trim();

  const hardCap = maxReplyLength(messageFormat);

  let truncated = false;
  if (out.length > hardCap) {
    out = out.slice(0, hardCap).trim();
    truncated = true;
  }

  return { text: out, truncated };
}
