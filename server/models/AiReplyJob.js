import mongoose from "mongoose";

// AiReplyJob → one AI reply task per eligible inbound SMS.
//
// Created by the inbound webhook (Phase 2) when a message is eligible for an
// AI reply, then picked up by aiReplyWorker (Phase 4), which builds context,
// calls Claude (Phase 3), applies guardrails, and either drafts or sends.
//
// Phase 1 defines the schema only — nothing reads or writes it yet.
const aiReplyJobSchema = new mongoose.Schema(
  {
    contactId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Contact",
      required: true,
      index: true,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      default: null,
      index: true,
    },
    // The inbound message that triggered this job.
    inboundMessageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SMSMessage",
      required: true,
    },

    // Job lifecycle.
    status: {
      type: String,
      enum: ["pending", "processing", "completed", "failed", "skipped"],
      default: "pending",
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    lastError: {
      type: String,
      default: "",
    },
    // When the worker claimed the job (status → processing). Used to spot
    // jobs left in "processing" by a crash or restart and recover them.
    claimedAt: {
      type: Date,
      default: null,
    },
    // Set when a reply is ready but the sending window is shut (P14). The job
    // stays pending and the worker skips it until this passes, so a text that
    // arrives at 2am is answered when the window opens instead of at 2am.
    deferredUntil: {
      type: Date,
      default: null,
      index: true,
    },

    // Structured AI output (filled in Phase 3/4). Mirrors the AI service's
    // { text, intent, confidence, escalate } contract.
    result: {
      text: { type: String, default: "" },
      intent: { type: String, default: "" },
      confidence: { type: Number, default: null },
      escalate: { type: Boolean, default: false },
    },

    // What the worker ultimately did with the result.
    decision: {
      type: String,
      enum: ["", "draft", "sent", "escalated", "suppressed"],
      default: "",
    },
    // The draft/sent outbound message this job produced, if any.
    outboundMessageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SMSMessage",
      default: null,
    },

    processedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Worker pulls oldest pending jobs first.
aiReplyJobSchema.index({ status: 1, createdAt: 1 });
// The worker's candidate query also filters on deferredUntil.
aiReplyJobSchema.index({ status: 1, deferredUntil: 1, createdAt: 1 });

export default mongoose.model("AiReplyJob", aiReplyJobSchema);
