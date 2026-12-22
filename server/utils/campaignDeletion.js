// campaignDeletion.js -> when a campaign may be deleted, and what goes with it.
//
// The old rule was "any enrollment at all blocks deletion", which made a
// finished test campaign permanently undeletable: nothing in the app can
// remove an enrollment, so the block could never be cleared except by hand in
// the database. The rule that was wanted is narrower — refuse while contacts
// could still be texted, and otherwise take the campaign's enrollment history
// with it.

// An enrollment the automation could still act on. "paused" counts: a paused
// campaign is resumable, so its contacts are not finished with.
export const LIVE_ENROLLMENT_STATUSES = ["active", "paused"];

// The rest are over and done with: completed, stopped, failed, replied.
export const TERMINAL_ENROLLMENT_STATUSES = [
  "completed",
  "stopped",
  "failed",
  "replied",
];

export function assessCampaignDeletion({
  exists = true,
  isActive = false,
  liveEnrollments = 0,
} = {}) {
  if (!exists) {
    return { ok: false, status: 404, message: "Campaign not found" };
  }

  // Switched on, so it can start texting again at the next worker run even
  // with nobody mid-sequence right now.
  if (isActive) {
    return {
      ok: false,
      status: 409,
      message: "Turn this campaign off before deleting it.",
    };
  }

  if (liveEnrollments > 0) {
    return {
      ok: false,
      status: 409,
      message:
        `${liveEnrollments} contact(s) are still in this campaign. ` +
        "Stop the campaign first, then delete it.",
    };
  }

  return { ok: true };
}

// Messages are deliberately NOT deleted: they are the record of what was
// actually sent and what it cost, and the Inbox and the spend figures read
// them. Deleting a campaign removes the plan and who was in it, not the
// history of texts that went out.
export function describeDeletion({ enrollments = 0, messages = 0 } = {}) {
  const parts = [`Campaign deleted`];
  parts.push(
    enrollments === 1 ? "1 enrollment removed" : `${enrollments} enrollments removed`
  );
  if (messages > 0) {
    parts.push(messages === 1 ? "1 message kept" : `${messages} messages kept`);
  }
  return `${parts[0]} — ${parts.slice(1).join(", ")}.`;
}
