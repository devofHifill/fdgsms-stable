// campaignFinishing.js -> P12: finishing a campaign by hand.
//
// "Finishing" already exists and already does the right thing: acceptsNewContacts
// returns false for it, so automationWorker starts nobody new while contacts
// already in the sequence keep getting their remaining steps. Until now only
// campaignScheduleService could set it, and only for an end date or contacts
// running out. This adds the third reason: someone asked for it.
//
// The decision is a pure function so the rules can be tested without a database;
// the controller does the conditional write.

import { acceptsNewContacts } from "../utils/campaignSchedule.js";

export const MANUAL_REASON = "manual";

function stateOf(campaign) {
  // Campaigns created before the state field default to running.
  return campaign?.state || "running";
}

function endedMessage(state) {
  return state === "stopped"
    ? "This campaign was stopped. Clone it to run it again."
    : "This campaign has completed. Clone it to run it again.";
}

// Start finishing: no new contacts, everyone already in it carries on.
function decideStart(campaign) {
  const state = stateOf(campaign);

  if (state === "stopped" || state === "completed") {
    return { ok: false, status: 409, message: endedMessage(state) };
  }

  if (state === "finishing") {
    return {
      ok: false,
      status: 409,
      message:
        campaign.finishingReason === MANUAL_REASON
          ? "This campaign is already finishing."
          : "This campaign is already finishing on its own; it is not starting new contacts.",
    };
  }

  return {
    ok: true,
    from: state,
    set: { state: "finishing", finishingReason: MANUAL_REASON, finishingAt: null },
    event: "campaign_finishing",
    log: "Set to finishing by hand: no new contacts; contacts already in it finish their steps",
    message: "This campaign will not start new contacts. Contacts already in it finish their steps.",
  };
}

// Undo it. Only a manual finish can be undone here: the other two reasons are
// the scheduler's, and it would simply set them again on its next run.
function decideResume(campaign, now) {
  const state = stateOf(campaign);

  if (state === "stopped" || state === "completed") {
    return { ok: false, status: 409, message: endedMessage(state) };
  }

  if (state === "running") {
    return { ok: false, status: 409, message: "This campaign is already taking new contacts." };
  }

  if (campaign.finishingReason !== MANUAL_REASON) {
    return {
      ok: false,
      status: 409,
      message:
        campaign.finishingReason === "end_date"
          ? "This campaign is finishing because it reached its end. Move the end date to re-open it."
          : "This campaign is finishing because every contact has had step 1. Adding contacts re-opens it.",
    };
  }

  // Resuming into a campaign whose end date has since passed would last about a
  // minute: the scheduler would set it back to finishing, with a different
  // reason. Say so instead of flickering.
  if (!acceptsNewContacts({ ...campaign, state: "running" }, now)) {
    return {
      ok: false,
      status: 409,
      message:
        "This campaign has reached its end date, so it cannot take new contacts. Move the end date first.",
    };
  }

  return {
    ok: true,
    from: state,
    set: { state: "running", finishingReason: "", finishingAt: null },
    event: "campaign_reopened",
    log: "Finishing undone by hand: the campaign starts new contacts again",
    message: "This campaign is taking new contacts again.",
  };
}

export function decideFinishingChange({ campaign, finishing, now = new Date() } = {}) {
  if (!campaign) return { ok: false, status: 404, message: "Campaign not found" };
  if (typeof finishing !== "boolean") {
    return { ok: false, status: 400, message: "finishing must be true or false" };
  }

  const decision = finishing ? decideStart(campaign) : decideResume(campaign, now);
  if (decision.ok && decision.set.state === "finishing") {
    decision.set.finishingAt = now;
  }
  return decision;
}
