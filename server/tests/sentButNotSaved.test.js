// Twilio takes a text, then saving it fails. Nothing may offer or cause a
// second copy of it. No database and no Twilio.
// Run with: npm test
import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

let sent, sendError;
mock.module("../services/twilioService.js", {
  namedExports: {
    sendSMS: async (sms) => {
      if (sendError) throw sendError;
      sent.push(sms);
      return { sid: "SM1", status: "accepted" };
    },
    lookupPhoneNumber: async () => { throw new Error("no lookup in tests"); },
    getTwilioClient: async () => { throw new Error("no Twilio in tests"); },
    getActiveTwilioConfig: async () => ({}),
    encryptStoredTwilioToken: async () => false,
    readStoredAuthToken: () => "",
    getStatusCallbackUrl: () => "",
  },
});

const { default: Contact } = await import("../models/Contact.js");
const { default: SMSMessage } = await import("../models/SMSMessage.js");
const { default: Enrollment } = await import("../models/Enrollment.js");
const { default: AutomationSettings } = await import("../models/AutomationSettings.js");
const { default: SuppressedNumber } = await import("../models/SuppressedNumber.js");
const { default: SystemLog } = await import("../models/SystemLog.js");
const { sendManualMessage, retryMessage } = await import("../controllers/messageController.js");
const { updateEnrollmentStatus } = await import("../controllers/enrollmentController.js");
const { updateAfterUnsavedSend } = await import("../jobs/automationWorker.js");

const ID = "64b000000000000000000001";
const HOUR = 60 * 60 * 1000;
const query = (value) => {
  const q = { select: () => q, sort: () => q, populate: () => q, lean: async () => value, then: (ok, no) => Promise.resolve(value).then(ok, no) };
  return q;
};
const contact = {
  _id: ID, phone: "+15550100", normalizedPhone: "+15550100", optedOut: false,
  lineTypeRaw: "mobile", lineTypeNormalized: "mobile", lineTypeCheckedAt: new Date(),
};
const run = async (handler, req) => {
  const out = { status: 200 };
  const res = { status: (c) => ((out.status = c), res), json: (b) => ((out.body = b), res) };
  await handler({ params: {}, query: {}, body: {}, ...req }, res);
  return out;
};

let stored, saveFails, created;
beforeEach(() => {
  mock.restoreAll();
  sent = []; sendError = null; saveFails = true; created = [];
  stored = {
    _id: ID, contactId: ID, direction: "outbound", body: "hi", status: "failed",
    save: async function () { if (saveFails) throw new Error("db down"); },
  };
  mock.method(Contact, "findOne", () => query(contact));
  mock.method(Contact, "findById", () => query(contact));
  mock.method(AutomationSettings, "findOne", () => query({}));
  mock.method(SuppressedNumber, "findOne", () => query(null));
  mock.method(SystemLog, "create", async (log) => log);
  mock.method(SMSMessage, "findById", async () => ({ ...stored }));
  mock.method(SMSMessage, "findOneAndUpdate", async (q, u) =>
    q.status.$in.includes(stored.status) ? Object.assign(stored, u.$set) : null);
  mock.method(SMSMessage, "create", async (doc) => {
    if (saveFails) throw new Error("db down");
    created.push(doc);
    return doc;
  });
});

test("a retry that was sent but not saved can't be retried again", async () => {
  const first = await run(retryMessage, { params: { id: ID } });
  assert.equal(first.status, 200);
  assert.match(first.body.warning, /Don't send it again/);
  assert.equal((await run(retryMessage, { params: { id: ID } })).status, 400);
  assert.equal(sent.length, 1);
});

test("a retry Twilio refuses can still be retried", async () => {
  sendError = new Error("twilio down"); saveFails = false;
  assert.equal((await run(retryMessage, { params: { id: ID } })).status, 500);
  assert.equal(stored.status, "failed");
});

test("a manual text that was sent but not saved is not reported as failed", async () => {
  const r = await run(sendManualMessage, { body: { contactId: ID, body: "hi" } });
  assert.equal(sent.length, 1);
  assert.equal(r.status, 200);
  assert.match(r.body.warning, /Don't send it again/);
});

test("a manual text Twilio refuses is still saved as failed", async () => {
  sendError = new Error("twilio down"); saveFails = false;
  const r = await run(sendManualMessage, { body: { contactId: ID, body: "hi" } });
  assert.equal(r.status, 500);
  assert.equal(created[0].status, "failed");
});

const campaign = { steps: [{ stepNumber: 1, delayHours: 0 }, { stepNumber: 2, delayHours: 72 }] };

test("an unsaved campaign text moves the contact to the next step, stopped", () => {
  const u = updateAfterUnsavedSend(campaign, campaign.steps[0], new Error("db down"));
  assert.equal(u.status, "stopped");
  assert.equal(u.currentStep, 2);
  assert.equal(u.awaitingDelivery.delayMs, 72 * HOUR);
});

test("an unsaved last text finishes the contact", () => {
  assert.equal(updateAfterUnsavedSend(campaign, campaign.steps[1], new Error("x")).status, "completed");
});

const resumeAt = async (current) => {
  let set;
  mock.method(Enrollment, "findById", () => query(current));
  mock.method(Enrollment, "findByIdAndUpdate", (_id, u) => ((set = u.$set), query({ _id: ID })));
  await run(updateEnrollmentStatus, { params: { id: ID }, body: { status: "active" } });
  return set.nextSendAt.getTime();
};

test("resuming that contact keeps the next step's delay", async () => {
  const now = new Date();
  const u = updateAfterUnsavedSend(campaign, campaign.steps[0], new Error("x"), now);
  assert.equal(await resumeAt(u), now.getTime() + 72 * HOUR);
});

test("resuming it after the delay has passed sends now, but not before a fixed date", async () => {
  const old = { status: "stopped", stopReason: "send_not_recorded", lastSentAt: new Date(0) };
  assert.ok(Math.abs((await resumeAt({ ...old, awaitingDelivery: { delayMs: HOUR } })) - Date.now()) < 5000);
  const notBefore = new Date(Date.now() + 5 * HOUR);
  assert.equal(await resumeAt({ ...old, awaitingDelivery: { delayMs: HOUR, notBefore } }), notBefore.getTime());
});
