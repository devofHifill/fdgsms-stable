// aiVolumeService.js → the message counts behind the AI reply limits.
// The rules that use them are in ai/guardrails.js.
import SMSMessage from "../models/SMSMessage.js";
import { startOfDayInTimeZone } from "../utils/timezone.js";
import { lastHumanActionAt } from "./ai/guardrails.js";

// Only texts Twilio accepted: a manual send that failed reached nobody.
const SENT = { direction: "outbound", providerMessageSid: { $gt: "" } };
const MAX_UNANSWERED = 50;

// AI texts sent to this contact since a human last stepped in, and since
// midnight in the account timezone, plus how many of those were the fallback.
export async function getAiVolume({ contactId, humanTakeover, timeZone, now = new Date() }) {
  const lastHumanText = await SMSMessage.findOne({
    ...SENT,
    contactId,
    $or: [
      { messageType: "manual" },
      // A draft someone approved was sent by a person.
      { messageType: "ai", "metadata.ai.approvedBy": { $gt: "" } },
    ],
  })
    .sort({ createdAt: -1 })
    .select("createdAt")
    .lean();

  const humanAt = lastHumanActionAt({ lastHumanTextAt: lastHumanText?.createdAt, humanTakeover });

  const ai = { contactId, direction: "outbound", messageType: "ai" };
  const sinceHumanQuery = humanAt ? { ...ai, createdAt: { $gt: humanAt } } : ai;
  const todayQuery = { ...ai, createdAt: { $gte: startOfDayInTimeZone(now, timeZone) } };
  const fallback = { "metadata.ai.fallback": true };

  const [sinceHuman, today, fallbackSinceHuman, fallbackToday] = await Promise.all([
    SMSMessage.countDocuments(sinceHumanQuery),
    SMSMessage.countDocuments(todayQuery),
    SMSMessage.countDocuments({ ...sinceHumanQuery, ...fallback }),
    SMSMessage.countDocuments({ ...todayQuery, ...fallback }),
  ]);
  return { sinceHuman, today, fallbackSinceHuman, fallbackToday };
}

// Everything the customer wrote since our last text, always including the
// message being answered. A second text that arrives while a job is waiting
// gets no job of its own, so looking at one message alone would miss it.
export async function getUnansweredInboundTexts(contactId, inbound) {
  const lastSent = await SMSMessage.findOne({ ...SENT, contactId })
    .sort({ createdAt: -1 })
    .select("createdAt")
    .lean();

  const recent = await SMSMessage.find({
    contactId,
    direction: "inbound",
    ...(lastSent ? { createdAt: { $gt: lastSent.createdAt } } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(MAX_UNANSWERED)
    .select("body")
    .lean();

  return [inbound.body, ...recent.map((m) => m.body)];
}
