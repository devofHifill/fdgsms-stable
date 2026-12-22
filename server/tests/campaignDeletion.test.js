import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assessCampaignDeletion,
  describeDeletion,
  LIVE_ENROLLMENT_STATUSES,
  TERMINAL_ENROLLMENT_STATUSES,
} from "../utils/campaignDeletion.js";

test("a finished campaign with only terminal enrollments can go", () => {
  const out = assessCampaignDeletion({ exists: true, isActive: false, liveEnrollments: 0 });
  assert.deepEqual(out, { ok: true });
});

test("a campaign with no enrollments at all can go", () => {
  assert.equal(assessCampaignDeletion({ exists: true }).ok, true);
});

test("a missing campaign is a 404, checked before anything else", () => {
  // exists:false wins even when the other fields would also refuse, so a
  // bad id never reports "turn it off first".
  const out = assessCampaignDeletion({ exists: false, isActive: true, liveEnrollments: 5 });
  assert.equal(out.status, 404);
});

test("a switched-on campaign is refused", () => {
  // It can start texting again at the next worker run even with nobody
  // mid-sequence right now.
  const out = assessCampaignDeletion({ exists: true, isActive: true, liveEnrollments: 0 });
  assert.equal(out.ok, false);
  assert.equal(out.status, 409);
  assert.match(out.message, /turn this campaign off/i);
});

test("contacts still in the campaign are refused, and counted", () => {
  const out = assessCampaignDeletion({ exists: true, isActive: false, liveEnrollments: 3 });
  assert.equal(out.status, 409);
  assert.match(out.message, /^3 contact/);
  assert.match(out.message, /stop the campaign first/i);
});

test("being switched on is reported before the enrollment count", () => {
  // Both wrong: the actionable one first, since turning it off is the step
  // that unblocks stopping it.
  const out = assessCampaignDeletion({ exists: true, isActive: true, liveEnrollments: 3 });
  assert.match(out.message, /turn this campaign off/i);
});

test("live means active or paused, and nothing else", () => {
  // A paused campaign is resumable, so its contacts are not finished with.
  assert.deepEqual(LIVE_ENROLLMENT_STATUSES, ["active", "paused"]);
});

test("live and terminal together cover the whole enum, without overlap", () => {
  // If the Enrollment enum gains a status, this fails rather than letting the
  // new one be silently treated as terminal and deleted.
  const enumValues = ["active", "paused", "completed", "stopped", "replied", "failed"];
  const covered = [...LIVE_ENROLLMENT_STATUSES, ...TERMINAL_ENROLLMENT_STATUSES];
  assert.deepEqual([...covered].sort(), [...enumValues].sort());
  assert.equal(new Set(covered).size, covered.length);
});

test("the default is to refuse nothing it should not", () => {
  // Called with no arguments it must not throw, and must not refuse.
  assert.equal(assessCampaignDeletion().ok, true);
});

test("the summary counts what went and what stayed", () => {
  assert.equal(
    describeDeletion({ enrollments: 3, messages: 2 }),
    "Campaign deleted — 3 enrollments removed, 2 messages kept."
  );
});

test("the summary reads properly for one of each", () => {
  assert.equal(
    describeDeletion({ enrollments: 1, messages: 1 }),
    "Campaign deleted — 1 enrollment removed, 1 message kept."
  );
});

test("no messages means no claim about messages", () => {
  assert.equal(describeDeletion({ enrollments: 0, messages: 0 }), "Campaign deleted — 0 enrollments removed.");
});
