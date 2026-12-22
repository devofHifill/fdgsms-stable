// Run with: node --test "tests/*.test.js"
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideFinishingChange,
  MANUAL_REASON,
} from "../services/campaignFinishing.js";

const NOW = new Date("2026-12-22T15:00:00Z");

function campaign(extra = {}) {
  return { _id: "c1", state: "running", finishingReason: "", schedule: {}, ...extra };
}

test("a running campaign can be set to finishing", () => {
  const d = decideFinishingChange({ campaign: campaign(), finishing: true, now: NOW });
  assert.equal(d.ok, true);
  assert.equal(d.from, "running");
  assert.deepEqual(d.set, {
    state: "finishing",
    finishingReason: MANUAL_REASON,
    finishingAt: NOW,
  });
  assert.equal(d.event, "campaign_finishing");
});

test("a campaign from before the state field counts as running", () => {
  const d = decideFinishingChange({
    campaign: { _id: "c1", schedule: {} },
    finishing: true,
    now: NOW,
  });
  assert.equal(d.ok, true);
  assert.equal(d.from, "running");
});

test("finishing it twice is refused", () => {
  const d = decideFinishingChange({
    campaign: campaign({ state: "finishing", finishingReason: MANUAL_REASON }),
    finishing: true,
    now: NOW,
  });
  assert.equal(d.ok, false);
  assert.equal(d.status, 409);
  assert.match(d.message, /already finishing/i);
});

test("a campaign finishing on its own says so rather than 'already finishing'", () => {
  const d = decideFinishingChange({
    campaign: campaign({ state: "finishing", finishingReason: "end_date" }),
    finishing: true,
    now: NOW,
  });
  assert.equal(d.ok, false);
  assert.match(d.message, /on its own/i);
});

test("a campaign that has ended cannot be set to finishing", () => {
  for (const state of ["completed", "stopped"]) {
    const d = decideFinishingChange({ campaign: campaign({ state }), finishing: true, now: NOW });
    assert.equal(d.ok, false, state);
    assert.equal(d.status, 409);
    assert.match(d.message, /clone it/i, state);
  }
});

test("a manual finish can be undone", () => {
  const d = decideFinishingChange({
    campaign: campaign({ state: "finishing", finishingReason: MANUAL_REASON }),
    finishing: false,
    now: NOW,
  });
  assert.equal(d.ok, true);
  assert.equal(d.from, "finishing");
  assert.deepEqual(d.set, { state: "running", finishingReason: "", finishingAt: null });
  assert.equal(d.event, "campaign_reopened");
});

test("the scheduler's own reasons cannot be undone here", () => {
  // Undoing either would last about a minute: updateCampaignStates would set
  // it straight back. Each says what would actually change it.
  const endDate = decideFinishingChange({
    campaign: campaign({ state: "finishing", finishingReason: "end_date" }),
    finishing: false,
    now: NOW,
  });
  assert.equal(endDate.ok, false);
  assert.match(endDate.message, /end date/i);

  const ranOut = decideFinishingChange({
    campaign: campaign({ state: "finishing", finishingReason: "contacts_ran_out" }),
    finishing: false,
    now: NOW,
  });
  assert.equal(ranOut.ok, false);
  assert.match(ranOut.message, /adding contacts/i);
});

test("undoing a manual finish is refused once the end date has passed", () => {
  // Otherwise it flips to running and the scheduler finishes it again a minute
  // later, with a different reason.
  const d = decideFinishingChange({
    campaign: campaign({
      state: "finishing",
      finishingReason: MANUAL_REASON,
      schedule: { endOn: new Date("2026-12-01T00:00:00Z") },
    }),
    finishing: false,
    now: NOW,
  });
  assert.equal(d.ok, false);
  assert.equal(d.status, 409);
  assert.match(d.message, /end date/i);
});

test("undoing works when the end date is still ahead", () => {
  const d = decideFinishingChange({
    campaign: campaign({
      state: "finishing",
      finishingReason: MANUAL_REASON,
      schedule: { endOn: new Date("2027-01-01T00:00:00Z") },
    }),
    finishing: false,
    now: NOW,
  });
  assert.equal(d.ok, true);
});

test("undoing a campaign that is already running is refused", () => {
  const d = decideFinishingChange({ campaign: campaign(), finishing: false, now: NOW });
  assert.equal(d.ok, false);
  assert.match(d.message, /already taking new contacts/i);
});

test("finishing must be a boolean", () => {
  for (const finishing of [undefined, null, "true", 1, {}]) {
    const d = decideFinishingChange({ campaign: campaign(), finishing, now: NOW });
    assert.equal(d.ok, false);
    assert.equal(d.status, 400);
  }
});

test("a missing campaign is a 404", () => {
  const d = decideFinishingChange({ campaign: null, finishing: true, now: NOW });
  assert.equal(d.ok, false);
  assert.equal(d.status, 404);
});

test("undoing never stamps finishingAt", () => {
  const d = decideFinishingChange({
    campaign: campaign({ state: "finishing", finishingReason: MANUAL_REASON }),
    finishing: false,
    now: NOW,
  });
  assert.equal(d.set.finishingAt, null);
});
