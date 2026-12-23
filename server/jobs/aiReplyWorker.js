// aiReplyWorker.js → background loop that turns pending AiReplyJobs into replies.
//
// Runs on an interval (wired in index.js), like runAutomationCycle. For each
// pending job it re-checks eligibility (state may have changed since enqueue),
// generates a reply via the AI service, then EITHER sends it (auto / confident
// hybrid) or stores it on the job as a draft/escalation for a human to review.
// The poll interval doubles as the human-takeover race buffer.

import AiReplyJob from "../models/AiReplyJob.js";
import Contact from "../models/Contact.js";
import Conversation from "../models/Conversation.js";
import SMSMessage from "../models/SMSMessage.js";

import { sendSMS as sendViaTwilio } from "../services/twilioService.js";
import { upsertConversation } from "../services/conversationService.js";
import { createSystemLog } from "../services/systemLogService.js";
import {
  getAiSettings,
  evaluateInboundAiEligibility,
} from "../services/aiReplyService.js";
import { generateAiReply as generateWithModel } from "../services/aiReplyGenerator.js";
import { getRecentAiHistory } from "../services/aiHistoryService.js";
import { checkDoNotText } from "../services/doNotTextService.js";
import { getAiVolume, getUnansweredInboundTexts } from "../services/aiVolumeService.js";
import {
  decideCapAction,
  decideOutcome,
  enforceMessageFormat,
  findEscalationKeyword,
  maxReplyLength,
  needsShorterReply,
} from "../services/ai/guardrails.js";
import { singleFlight } from "../utils/singleFlight.js";
import { getAutomationSettings } from "../services/automationSettingsService.js";
import { decideAiSendTiming } from "../services/ai/sendWindow.js";

const MAX_JOBS_PER_RUN = 10;
// A job still "processing" after this long was abandoned by a crash/restart.
export const STUCK_JOB_MS = 5 * 60 * 1000;

export function maxAttemptsFor(settings) {
  return (Number(settings?.retryLimit) || 2) + 1;
}

// Atomically move one job pending → processing. Returns the claimed job, or
// null if another run (or another server process) already took it.
export async function claimAiReplyJob(jobId, now = new Date()) {
  return AiReplyJob.findOneAndUpdate(
    { _id: jobId, status: "pending" },
    { $set: { status: "processing", claimedAt: now }, $inc: { attempts: 1 } },
    { returnDocument: "after" }
  );
}

// Jobs abandoned in "processing" block every future AI reply for that contact
// (the enqueue dedup sees them as in flight). Put them back in the queue, or
// fail them if they are out of attempts. Jobs from before claimedAt existed
// are judged by updatedAt.
export async function recoverStuckAiReplyJobs(settings, now = new Date()) {
  const cutoff = new Date(now.getTime() - STUCK_JOB_MS);
  const stale = {
    status: "processing",
    $or: [
      { claimedAt: { $lt: cutoff } },
      { claimedAt: null, updatedAt: { $lt: cutoff } },
    ],
  };
  const maxAttempts = maxAttemptsFor(settings);
  const error = "Recovered: job was left in processing (worker crash or restart)";

  const failed = await AiReplyJob.updateMany(
    { ...stale, attempts: { $gte: maxAttempts } },
    { $set: { status: "failed", lastError: error, processedAt: now, claimedAt: null } }
  );
  const requeued = await AiReplyJob.updateMany(stale, {
    $set: { status: "pending", lastError: error, claimedAt: null },
  });

  const counts = {
    requeued: requeued.modifiedCount || 0,
    failed: failed.modifiedCount || 0,
  };

  if (counts.requeued || counts.failed) {
    await createSystemLog({
      level: "warn",
      category: "ai",
      event: "ai_reply_jobs_recovered",
      message: `Recovered stuck AI reply jobs: ${counts.requeued} requeued, ${counts.failed} failed`,
      metadata: counts,
    });
  }

  return counts;
}

async function finalize(job, { status, decision, error }) {
  job.status = status;
  if (decision !== undefined) job.decision = decision;
  job.lastError = error || "";
  job.processedAt = new Date();
  await job.save();
}

// Suppressed / not-sent for a benign reason (no retry).
async function skip(job, reason) {
  await finalize(job, { status: "skipped", decision: "suppressed", error: reason });

  await createSystemLog({
    level: "info",
    category: "ai",
    event: "ai_reply_skipped",
    message: `AI reply skipped: ${reason}`,
    contactId: job.contactId,
    metadata: { jobId: String(job._id), reason },
  });
}

// Outside the sending window — put the job back to sleep until the window
// opens (P14). Deliberately not an error and not a retry: claimAiReplyJob
// counted an attempt on the way in, and giving it back means a text that
// arrives overnight still has its full retry budget in the morning.
async function holdUntilWindow(job, until, reason) {
  job.status = "pending";
  job.deferredUntil = until;
  job.claimedAt = null;
  job.attempts = Math.max(0, (job.attempts || 1) - 1);
  job.lastError = "";
  await job.save();

  await createSystemLog({
    level: "info",
    category: "ai",
    event: "ai_reply_held_outside_window",
    message: `AI reply held until the sending window opens (${until.toISOString()})`,
    contactId: job.contactId,
    metadata: { jobId: String(job._id), reason, until: until.toISOString() },
  });
}

// Error path — retry until retryLimit is exhausted, then fail.
async function retryOrFail(job, settings, errorMessage) {
  const maxAttempts = maxAttemptsFor(settings);

  if (job.attempts >= maxAttempts) {
    await finalize(job, { status: "failed", error: errorMessage });
  } else {
    // Leave it pending so the next cycle retries it.
    job.status = "pending";
    job.lastError = errorMessage;
    await job.save();
  }

  await createSystemLog({
    level: "error",
    category: "ai",
    event: "ai_reply_error",
    message: errorMessage,
    contactId: job.contactId,
    metadata: {
      jobId: String(job._id),
      attempts: job.attempts,
      willRetry: job.status === "pending",
    },
  });
}

// Keep the reply on the job for the human inbox; send nothing.
async function holdForHuman(job, reply, outcome, reason) {
  await finalize(job, { status: "completed", decision: outcome });

  await createSystemLog({
    level: "info",
    category: "ai",
    event: outcome === "escalated" ? "ai_reply_escalated" : "ai_reply_drafted",
    message: `AI reply ${outcome} for human review`,
    contactId: job.contactId,
    metadata: {
      jobId: String(job._id),
      intent: reply.intent,
      confidence: reply.confidence,
      ...(reason ? { reason } : {}),
    },
  });
}

function storeResult(job, reply) {
  job.result = {
    text: reply.text,
    intent: reply.intent,
    confidence: reply.confidence,
    escalate: reply.escalate,
  };
}

// `job` has already been claimed (status "processing") by claimAiReplyJob.
// The last argument lets tests replace the AI call and the send.
export async function processAiReplyJob(
  job,
  settings,
  automation,
  { sendSMS = sendViaTwilio, generateAiReply = generateWithModel } = {}
) {
  const [contact, inbound] = await Promise.all([
    Contact.findById(job.contactId),
    SMSMessage.findById(job.inboundMessageId),
  ]);

  if (!contact || !inbound) {
    return skip(job, "missing_contact_or_message");
  }

  const conversation = job.conversationId
    ? await Conversation.findById(job.conversationId)
    : await Conversation.findOne({ contactId: job.contactId });

  // Re-evaluate the layered gate at send time — opt-out, human takeover, or an
  // AI-off toggle may have happened between enqueue and now.
  const toNumber = inbound.metadata?.to || "";
  const { eligible, reason } = evaluateInboundAiEligibility({
    contact,
    conversation,
    settings,
    toNumber,
  });
  if (!eligible) {
    return skip(job, reason);
  }

  // Never double-text: if we've already replied since the inbound, hold off.
  if (settings.volumeLimits?.neverDoubleText && conversation?.lastDirection === "outbound") {
    return skip(job, "already_replied");
  }

  if (!contact.normalizedPhone) {
    return skip(job, "missing_phone");
  }

  // Do-not-text list: AI replies follow the Settings choice (block / warn).
  const dnt = await checkDoNotText(contact.normalizedPhone, "ai");
  if (dnt.blocked) {
    return skip(job, "do_not_text_list");
  }

  // An escalation keyword in anything the customer wrote since our last text
  // means a human answers, whatever the reply mode.
  const findKeyword = async () =>
    findEscalationKeyword(
      await getUnansweredInboundTexts(contact._id, inbound),
      settings.escalationKeywords
    );
  let holdReason = (await findKeyword()) ? "escalation_keyword" : "";

  // Conversation limits. In draft mode a human approves every text, so there
  // is nothing to limit.
  let cap = { action: "none", reason: "" };
  if (!holdReason && settings.replyMode !== "draft") {
    cap = decideCapAction({
      volume: await getAiVolume({
        contactId: contact._id,
        humanTakeover: conversation?.humanTakeover,
        timeZone: automation.timezone,
      }),
      volumeLimits: settings.volumeLimits,
      fallbackMessage: settings.persona?.fallbackMessage,
    });
    if (cap.action === "silent") return skip(job, cap.reason);
    if (cap.action === "escalate") holdReason = cap.reason;
  }
  const isFallback = cap.action === "fallback";

  // The window gate, part one. In auto mode every reply is a send, so a
  // closed window means this generation could not be used — skip the AI call
  // rather than pay for it and throw the answer away. Draft and hybrid still
  // generate: a draft written at 2am is harmless, and only the send is gated.
  // A reply held for a human isn't a send either, so it reaches them now.
  if (settings.replyMode === "auto" && !holdReason) {
    const timing = decideAiSendTiming({
      now: new Date(),
      sendingWindow: automation.sendingWindow,
      timeZone: automation.timezone,
      waitingSince: job.createdAt,
    });
    if (timing.action === "drop") return skip(job, timing.reason);
    if (timing.action === "hold") return holdUntilWindow(job, timing.until, timing.reason);
  }

  // Latest messages (returned oldest first) for context.
  const history = await getRecentAiHistory(contact._id);

  const request = {
    settings,
    contact,
    history,
    // Usually already in the history. Passing it again would put it after
    // anything the customer has written since, and the AI would answer the
    // older text. Held overnight jobs make that common.
    inboundText: history.some((m) => String(m._id) === String(inbound._id))
      ? ""
      : inbound.body,
  };

  let reply;
  try {
    // The fallback is the user's own text: no AI call needed.
    reply = isFallback
      ? {
          text: settings.persona.fallbackMessage.trim(),
          intent: "cap_fallback",
          confidence: null,
          escalate: false,
        }
      : await generateAiReply(request);
  } catch (genErr) {
    if (!holdReason) {
      return retryOrFail(job, settings, genErr.message || "AI generation failed");
    }
    // A human has to see this one anyway; they just get no suggested text.
    reply = { text: "", intent: "", confidence: null, escalate: true };
  }

  storeResult(job, reply);

  const outcomeOf = (r) =>
    decideOutcome({
      replyMode: settings.replyMode,
      escalate: r.escalate || Boolean(holdReason),
      confidence: r.confidence,
      minConfidenceToSend: settings.minConfidenceToSend,
    });
  const outcome = isFallback ? "sent" : outcomeOf(reply);

  // Draft / escalation → hold on the job for the human inbox; send nothing.
  if (outcome !== "sent") return holdForHuman(job, reply, outcome, holdReason);

  // The window gate, part two: this one is a real send, whatever the mode.
  // Drafts and escalations have already returned above, so nothing here
  // delays a human's reading pile — only an outbound text.
  const sendTiming = decideAiSendTiming({
    now: new Date(),
    sendingWindow: automation.sendingWindow,
    timeZone: automation.timezone,
    waitingSince: job.createdAt,
  });
  if (sendTiming.action === "drop") return skip(job, sendTiming.reason);
  if (sendTiming.action === "hold") return holdUntilWindow(job, sendTiming.until, sendTiming.reason);

  // Too long → ask once for a shorter version. If that fails or is still too
  // long, the format guard below cuts it.
  if (!isFallback && needsShorterReply(reply.text, settings.messageFormat)) {
    try {
      const shorter = await generateAiReply({
        ...request,
        shorten: { text: reply.text, maxLength: maxReplyLength(settings.messageFormat) },
      });
      // No usable text is a failed rewrite, not a request for a human.
      if (shorter.text) {
        reply = shorter;
        storeResult(job, reply);
        const shorterOutcome = outcomeOf(reply);
        if (shorterOutcome !== "sent") return holdForHuman(job, reply, shorterOutcome);
      }
    } catch (genErr) {
      console.error("AI shorten failed, truncating instead:", genErr.message);
    }
  }

  // Writing the reply takes seconds. A STOP, a takeover or an AI-off that
  // arrived meanwhile must win, so check the gate again on fresh data.
  const [freshContact, freshConversation] = await Promise.all([
    Contact.findById(contact._id),
    Conversation.findOne({ contactId: contact._id }),
  ]);
  const recheck = evaluateInboundAiEligibility({
    contact: freshContact,
    conversation: freshConversation,
    settings,
    toNumber,
  });
  if (!freshContact || !recheck.eligible) {
    return skip(job, freshContact ? recheck.reason : "missing_contact_or_message");
  }

  // Same for an escalation keyword.
  if (await findKeyword()) {
    return holdForHuman(job, reply, "escalated", "escalation_keyword");
  }

  // Auto / confident-hybrid / fallback → format-guard and send.
  const { text: formatted } = enforceMessageFormat(reply.text, settings.messageFormat);
  const signature = settings.persona?.signature
    ? `\n${settings.persona.signature}`
    : "";
  const body = `${formatted}${signature}`.trim();

  let accepted = null; // Twilio's response, once it has taken the text
  try {
    const response = await sendSMS({ to: contact.normalizedPhone, body });
    accepted = response;

    const message = await SMSMessage.create({
      contactId: contact._id,
      phone: contact.phone,
      normalizedPhone: contact.normalizedPhone,
      direction: "outbound",
      body,
      provider: "twilio",
      providerMessageSid: response.sid || "",
      status: response.status || "queued",
      enrollmentId: null,
      campaignId: null,
      stepNumber: null,
      messageType: "ai",
      metadata: {
        ai: {
          jobId: String(job._id),
          intent: reply.intent,
          confidence: reply.confidence,
          // Counted by getAiVolume so the fallback goes out only once.
          ...(isFallback ? { fallback: true, reason: cap.reason } : {}),
        },
      },
    });

    await upsertConversation({
      contactId: contact._id,
      normalizedPhone: contact.normalizedPhone,
      message: body,
      direction: "outbound",
    });

    job.outboundMessageId = message._id;
    await finalize(job, { status: "completed", decision: "sent" });

    await createSystemLog({
      level: "info",
      category: "ai",
      event: "ai_reply_sent",
      message: "AI reply sent",
      contactId: contact._id,
      metadata: {
        jobId: String(job._id),
        messageId: String(message._id),
        intent: reply.intent,
        confidence: reply.confidence,
      },
    });
  } catch (sendErr) {
    // The reply went out and only saving it failed: a retry would text twice.
    if (accepted) {
      const error = `Reply was sent but could not be saved: ${sendErr.message || "unknown error"}`;
      await finalize(job, { status: "completed", decision: "sent", error });
      await createSystemLog({
        level: "error",
        category: "ai",
        event: "ai_reply_not_recorded",
        message: error,
        contactId: contact._id,
        metadata: { jobId: String(job._id), providerMessageSid: accepted.sid || "" },
      });
      return;
    }
    return retryOrFail(job, settings, sendErr.message || "AI send failed");
  }
}

async function aiReplyCycle() {
  try {
    const settings = await getAiSettings();

    // Global gate — worker does nothing while AI is off.
    if (!settings.enabled || settings.replyMode === "off") {
      return;
    }

    await recoverStuckAiReplyJobs(settings);

    // The sending window lives in Automation settings, which is also where
    // the account timezone is. One read per cycle, shared by every job.
    const automation = await getAutomationSettings();

    // Jobs held for a closed window stay pending with a deferredUntil in the
    // future; leave them alone until it passes, or the worker would re-claim
    // them on every poll.
    const now = new Date();
    const candidates = await AiReplyJob.find({
      status: "pending",
      $or: [{ deferredUntil: null }, { deferredUntil: { $lte: now } }],
    })
      .sort({ createdAt: 1 })
      .limit(MAX_JOBS_PER_RUN)
      .select("_id")
      .lean();

    for (const { _id } of candidates) {
      const job = await claimAiReplyJob(_id);
      if (!job) continue; // claimed elsewhere — never process a job twice

      try {
        await processAiReplyJob(job, settings, automation);
      } catch (err) {
        console.error("AI reply job error:", err);
        await createSystemLog({
          level: "error",
          category: "ai",
          event: "ai_reply_job_crashed",
          message: err.message || "Unexpected AI reply job error",
          metadata: { jobId: String(job._id) },
        });
      }
    }
  } catch (error) {
    console.error("runAiReplyCycle fatal error:", error);
    await createSystemLog({
      level: "error",
      category: "ai",
      event: "ai_reply_cycle_fatal_error",
      message: error.message || "Fatal AI reply cycle error",
    });
  }
}

// Interval ticks that arrive while a cycle is still running are skipped.
export const runAiReplyCycle = singleFlight(aiReplyCycle);
