// The AI reply worker obeying the limits and escalation keywords, end to end
// against an in-memory message list. No database, no Twilio, no OpenAI.
// Run with: node --test "tests/*.test.js"
import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import Contact from "../models/Contact.js";
import Conversation from "../models/Conversation.js";
import SMSMessage from "../models/SMSMessage.js";
import SuppressedNumber from "../models/SuppressedNumber.js";
import SystemLog from "../models/SystemLog.js";
import { processAiReplyJob } from "../jobs/aiReplyWorker.js";
import { getAiVolume } from "../services/aiVolumeService.js";

let messages, conversation, sent, generated, replies, clock;

// Just the query operators the worker uses.
const get = (doc, path) => path.split(".").reduce((o, k) => o?.[k], doc);
const matches = (doc, query) =>
  Object.entries(query).every(([key, want]) => {
    if (key === "$or") return want.some((q) => matches(doc, q));
    const value = get(doc, key);
    if (want === null || typeof want !== "object" || want instanceof Date) return value === want;
    return Object.entries(want).every(([op, x]) => {
      if (op === "$gt") return value !== undefined && value > x;
      if (op === "$gte") return value !== undefined && value >= x;
      throw new Error(`unsupported operator ${op}`);
    });
  });
// A chainable, awaitable query. Every sort in this code is newest first.
const query = (result) => {
  const q = { sort: () => q, limit: () => q, select: () => q, lean: async () => result() };
  return q;
};
const newestFirst = (where) =>
  messages.filter((m) => matches(m, where)).sort((a, b) => b.createdAt - a.createdAt);

const contact = { _id: "c1", phone: "+15550100", normalizedPhone: "+15550100", aiMode: "default" };

mock.method(Contact, "findById", async () => contact);
mock.method(Conversation, "findOne", async () => conversation);
mock.method(Conversation, "findOneAndUpdate", async (_q, u) => Object.assign(conversation, u.$set));
mock.method(SuppressedNumber, "findOne", () => query(() => null));
mock.method(SystemLog, "create", async (log) => log);
mock.method(SMSMessage, "findById", async (id) => messages.find((m) => m._id === id));
mock.method(SMSMessage, "find", (q) => query(() => newestFirst(q)));
mock.method(SMSMessage, "findOne", (q) => query(() => newestFirst(q)[0] || null));
mock.method(SMSMessage, "countDocuments", async (q) => messages.filter((m) => matches(m, q)).length);
mock.method(SMSMessage, "create", async (doc) => add(doc));

function add(doc) {
  const saved = { _id: `m${messages.length + 1}`, contactId: "c1", createdAt: new Date(clock++), ...doc };
  messages.push(saved);
  return saved;
}
const outbound = (over) => add({ direction: "outbound", providerMessageSid: "SM", messageType: "ai", body: "x", ...over });

const settingsWith = (over = {}) => ({
  enabled: true,
  replyMode: "auto",
  defaultContactAiEnabled: true,
  persona: { fallbackMessage: "Someone will follow up." },
  messageFormat: { maxChars: 160, maxSegments: 1, onTooLong: "regenerate" },
  minConfidenceToSend: 0.6,
  escalationKeywords: ["refund"],
  ...over,
  volumeLimits: {
    maxRepliesWithoutHuman: 3,
    maxPerConversationPerDay: 10,
    neverDoubleText: true,
    onCapHit: "escalate",
    ...over.volumeLimits,
  },
});
const alwaysOpen = { timezone: "America/New_York", sendingWindow: { startHour: 0, endHour: 0 } };

const deps = {
  sendSMS: async ({ body }) => {
    sent.push(body);
    return { sid: "SMnew", status: "queued" };
  },
  generateAiReply: async (args) => {
    generated.push(args);
    const next = replies.shift() || "AI answer";
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next();
    return { text: next, intent: "other", confidence: 0.9, escalate: false };
  },
};

// The customer texts, and the worker handles the job.
async function inbound(body, settings, automation = alwaysOpen) {
  const message = add({ direction: "inbound", messageType: "inbound", body });
  conversation.lastDirection = "inbound";
  return runJob(message, settings, automation);
}
async function runJob(message, settings, automation = alwaysOpen) {
  const job = {
    _id: "job", contactId: "c1", inboundMessageId: message._id,
    status: "processing", attempts: 1, createdAt: new Date(), save: async () => {},
  };
  await processAiReplyJob(job, settings, automation, deps);
  return job;
}

beforeEach(() => {
  messages = [];
  conversation = { lastDirection: "inbound", humanTakeover: { active: false } };
  sent = [];
  generated = [];
  replies = [];
  clock = Date.now();
});

test("auto mode stops at the replies-without-a-human limit and holds the rest", async () => {
  const decisions = [];
  for (let i = 0; i < 6; i += 1) decisions.push((await inbound("hi", settingsWith())).decision);
  assert.deepEqual(decisions, ["sent", "sent", "sent", "escalated", "escalated", "escalated"]);
  assert.equal(sent.length, 3);
});

test("the held reply keeps the AI's text as a suggestion", async () => {
  for (let i = 0; i < 3; i += 1) outbound();
  const job = await inbound("hi", settingsWith());
  assert.equal(job.status, "completed");
  assert.equal(job.result.text, "AI answer");
});

test("a manual text, approved draft or takeover starts the count again", async () => {
  const settings = settingsWith({ volumeLimits: { maxPerConversationPerDay: 100 } });
  const fill = () => { for (let i = 0; i < 3; i += 1) outbound(); };

  fill();
  outbound({ messageType: "manual" });
  assert.equal((await inbound("hi", settings)).decision, "sent");

  fill();
  outbound({ metadata: { ai: { approvedBy: "admin" } } });
  assert.equal((await inbound("hi", settings)).decision, "sent");

  fill();
  conversation.humanTakeover.releasedAt = new Date(clock++);
  assert.equal((await inbound("hi", settings)).decision, "sent");
});

test("a manual text that failed or a campaign text does not start the count again", async () => {
  for (let i = 0; i < 3; i += 1) outbound();
  outbound({ messageType: "manual", providerMessageSid: "" });
  outbound({ messageType: "automation" });
  assert.equal((await inbound("hi", settingsWith())).decision, "escalated");
});

test("the daily limit holds even when a human has just replied", async () => {
  const settings = settingsWith({ volumeLimits: { maxPerConversationPerDay: 2 } });
  outbound();
  outbound();
  outbound({ messageType: "manual" });
  assert.equal((await inbound("hi", settings)).decision, "escalated");
  assert.equal(sent.length, 0);
});

test("today starts at midnight in the account timezone", async () => {
  // 04:30 UTC on Dec 2 is 23:30 on Dec 1 in New York.
  outbound({ createdAt: new Date("2026-12-02T04:30:00Z") });
  outbound({ createdAt: new Date("2026-12-02T05:30:00Z") });
  const now = new Date("2026-12-02T15:00:00Z");
  const count = async (timeZone) => (await getAiVolume({ contactId: "c1", timeZone, now })).today;
  assert.equal(await count("America/New_York"), 1);
  assert.equal(await count("UTC"), 2);
});

test("silent sends nothing and does not call the AI", async () => {
  for (let i = 0; i < 3; i += 1) outbound();
  const job = await inbound("hi", settingsWith({ volumeLimits: { onCapHit: "silent" } }));
  assert.equal(job.decision, "suppressed");
  assert.equal(job.lastError, "cap_replies_without_human");
  assert.equal(sent.length + generated.length, 0);
});

for (const replyMode of ["auto", "hybrid"]) {
  test(`fallback is sent exactly once past the limit (${replyMode})`, async () => {
    const settings = settingsWith({ replyMode, volumeLimits: { onCapHit: "fallback" } });
    const decisions = [];
    for (let i = 0; i < 7; i += 1) decisions.push((await inbound("hi", settings)).decision);
    assert.deepEqual(decisions, ["sent", "sent", "sent", "sent", "escalated", "escalated", "escalated"]);
    assert.deepEqual(sent, ["AI answer", "AI answer", "AI answer", "Someone will follow up."]);
  });
}

test("a fallback waits for the sending window like any other text", async () => {
  for (let i = 0; i < 3; i += 1) outbound();
  const hour = new Date().getUTCHours();
  const closed = { timezone: "UTC", sendingWindow: { startHour: (hour + 3) % 24, endHour: (hour + 5) % 24 } };
  const settings = settingsWith({ replyMode: "hybrid", volumeLimits: { onCapHit: "fallback" } });
  const job = await inbound("hi", settings, closed);
  assert.equal(job.status, "pending");
  assert.ok(job.deferredUntil);
  assert.equal(sent.length, 0);
});

for (const replyMode of ["auto", "hybrid", "draft"]) {
  test(`an escalation keyword holds the reply (${replyMode})`, async () => {
    const job = await inbound("I want a refund", settingsWith({ replyMode }));
    assert.equal(job.decision, "escalated");
    assert.equal(sent.length, 0);
  });
}

test("a keyword beats the fallback and silent settings", async () => {
  for (const onCapHit of ["fallback", "silent"]) {
    for (let i = 0; i < 3; i += 1) outbound();
    const job = await inbound("refund please", settingsWith({ volumeLimits: { onCapHit } }));
    assert.equal(job.decision, "escalated");
  }
  assert.equal(sent.length, 0);
});

test("a keyword reaches the human at once, outside the sending window too", async () => {
  const hour = new Date().getUTCHours();
  const closed = { timezone: "UTC", sendingWindow: { startHour: (hour + 3) % 24, endHour: (hour + 5) % 24 } };
  assert.equal((await inbound("refund", settingsWith(), closed)).decision, "escalated");
});

test("a keyword still reaches the human when the AI call fails", async () => {
  replies = [new Error("OpenAI down")];
  const job = await inbound("refund", settingsWith());
  assert.equal(job.status, "completed");
  assert.equal(job.decision, "escalated");
});

test("a follow-up text does not get past an unanswered keyword", async () => {
  const settings = settingsWith();
  await inbound("I want a refund", settings);
  assert.equal((await inbound("hello?", settings)).decision, "escalated");
  // Once a human has answered, the AI may reply again.
  outbound({ messageType: "manual" });
  assert.equal((await inbound("thanks, what are your hours", settings)).decision, "sent");
});

test("a keyword that arrives while the reply is being written stops it", async () => {
  replies = [
    () => {
      add({ direction: "inbound", body: "actually, refund me" });
      return { text: "Sure!", intent: "other", confidence: 0.9, escalate: false };
    },
  ];
  assert.equal((await inbound("hi", settingsWith())).decision, "escalated");
  assert.equal(sent.length, 0);
});

test("a reply that is too long is rewritten once", async () => {
  replies = ["x".repeat(200), "short"];
  await inbound("hi", settingsWith());
  assert.deepEqual(sent, ["short"]);
  assert.deepEqual(generated[1].shorten, { text: "x".repeat(200), maxLength: 160 });
});

test("a rewrite that is still too long, or fails, is cut", async () => {
  replies = ["x".repeat(200), "y".repeat(200)];
  await inbound("hi", settingsWith());
  replies = ["x".repeat(200), new Error("OpenAI down")];
  await inbound("hi", settingsWith());
  assert.deepEqual(sent, ["y".repeat(160), "x".repeat(160)]);
  assert.equal(generated.length, 4);
});

test("truncate cuts without a second AI call", async () => {
  replies = ["x".repeat(200)];
  await inbound("hi", settingsWith({ messageFormat: { maxChars: 160, maxSegments: 1, onTooLong: "truncate" } }));
  assert.deepEqual(sent, ["x".repeat(160)]);
  assert.equal(generated.length, 1);
});
