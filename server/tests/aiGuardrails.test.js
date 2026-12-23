// Run with: node --test "tests/*.test.js"
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideCapAction,
  findEscalationKeyword,
  lastHumanActionAt,
  maxReplyLength,
  needsShorterReply,
} from "../services/ai/guardrails.js";
import { generateAiReply } from "../services/aiReplyGenerator.js";

const none = { sinceHuman: 0, today: 0, fallbackSinceHuman: 0, fallbackToday: 0 };
const limits = (over = {}) => ({
  maxRepliesWithoutHuman: 3,
  maxPerConversationPerDay: 5,
  onCapHit: "escalate",
  ...over,
});
const decide = (volume, over, fallbackMessage = "We'll follow up.") =>
  decideCapAction({ volume: { ...none, ...volume }, volumeLimits: limits(over), fallbackMessage });

test("keywords match in any case, with simple endings and as phrases", () => {
  assert.equal(findEscalationKeyword("I want a REFUND!", ["refund"]), "refund");
  assert.equal(findEscalationKeyword("are refunds ok", ["Refund"]), "Refund");
  assert.equal(findEscalationKeyword("I was refunded wrong", ["refund"]), "refund");
  assert.equal(findEscalationKeyword("my lawyer's calling", ["lawyer"]), "lawyer");
  assert.equal(findEscalationKeyword("let me speak  to a\nmanager", ["speak to a manager"]), "speak to a manager");
  assert.equal(findEscalationKeyword("don’t text me", ["don't text"]), "don't text");
});

test("keywords do not match inside other words", () => {
  assert.equal(findEscalationKeyword("no issue at all", ["sue"]), "");
  assert.equal(findEscalationKeyword("nonrefundable?", ["refund"]), "");
});

test("blank keywords and regex characters are safe", () => {
  assert.equal(findEscalationKeyword("hello", ["", "  "]), "");
  assert.equal(findEscalationKeyword("hello", undefined), "");
  assert.equal(findEscalationKeyword("hello", [".*", "a+b"]), "");
  assert.equal(findEscalationKeyword("is it $50 (total)?", ["(total)"]), "(total)");
});

test("any of several texts can carry the keyword", () => {
  assert.equal(findEscalationKeyword(["hello?", undefined, "I'll call a lawyer"], ["lawyer"]), "lawyer");
});

test("below both limits nothing happens", () => {
  assert.equal(decide({ sinceHuman: 2, today: 4 }).action, "none");
});

test("replies-without-a-human limit is hit at the limit", () => {
  assert.deepEqual(decide({ sinceHuman: 3, today: 3 }), { action: "escalate", reason: "cap_replies_without_human" });
});

test("daily limit is hit at the limit, even right after a human reply", () => {
  assert.deepEqual(decide({ sinceHuman: 0, today: 5 }), { action: "escalate", reason: "cap_per_conversation_per_day" });
});

test("silent does nothing", () => {
  assert.equal(decide({ sinceHuman: 3 }, { onCapHit: "silent" }).action, "silent");
});

test("fallback goes out once, then the conversation waits for a human", () => {
  const over = { onCapHit: "fallback" };
  assert.equal(decide({ sinceHuman: 3 }, over).action, "fallback");
  assert.equal(decide({ sinceHuman: 4, fallbackSinceHuman: 1 }, over).action, "escalate");
  assert.equal(decide({ today: 5 }, over).action, "fallback");
  // A human stepped in after today's fallback, but the day is still used up.
  assert.equal(decide({ today: 6, fallbackToday: 1 }, over).action, "escalate");
  // Both limits hit: a fallback under either one is enough.
  assert.equal(decide({ sinceHuman: 9, today: 5, fallbackSinceHuman: 1 }, over).action, "escalate");
});

test("an empty fallback message escalates instead of sending nothing", () => {
  assert.equal(decide({ sinceHuman: 3 }, { onCapHit: "fallback" }, "  ").action, "escalate");
});

test("missing limits use the schema defaults", () => {
  const at = (volume) => decideCapAction({ volume: { ...none, ...volume } }).action;
  assert.equal(at({ sinceHuman: 4, today: 9 }), "none");
  assert.equal(at({ sinceHuman: 5 }), "escalate");
  assert.equal(at({ today: 10 }), "escalate");
});

test("the last human action is the latest text, takeover or release", () => {
  assert.equal(lastHumanActionAt({}), null);
  const at = lastHumanActionAt({
    lastHumanTextAt: new Date("2026-12-01T10:00:00Z"),
    humanTakeover: { claimedAt: new Date("2026-12-02T10:00:00Z"), releasedAt: null },
  });
  assert.equal(at.toISOString(), "2026-12-02T10:00:00.000Z");
});

test("onTooLong decides between a rewrite and a cut", () => {
  const format = { maxChars: 10, maxSegments: 2 };
  assert.equal(maxReplyLength(format), 20);
  assert.equal(needsShorterReply("x".repeat(21), { ...format, onTooLong: "regenerate" }), true);
  assert.equal(needsShorterReply("x".repeat(20), { ...format, onTooLong: "regenerate" }), false);
  assert.equal(needsShorterReply("x".repeat(21), { ...format, onTooLong: "truncate" }), false);
});

test("a rewrite request tells the model the earlier text and the limit", async () => {
  let seen;
  await generateAiReply(
    { settings: { apiKey: "test" }, inboundText: "hi", shorten: { text: "long one", maxLength: 42 } },
    { callModel: async (args) => ((seen = args.system), "{}") }
  );
  assert.match(seen, /"long one"/);
  assert.match(seen, /at most 42 characters/);
});
