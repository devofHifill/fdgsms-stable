// Run with: node --test "tests/*.test.js"
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideAiSendTiming,
  nextWindowOpening,
  MAX_HOLD_MS,
} from "../services/ai/sendWindow.js";

const nineToSix = { startHour: 9, endHour: 18 };
const ny = "America/New_York";

test("inside the window the reply goes out", () => {
  const tenAmEst = new Date("2026-11-27T15:00:00Z");
  assert.deepEqual(decideAiSendTiming({ now: tenAmEst, sendingWindow: nineToSix, timeZone: ny, waitingSince: tenAmEst }), {
    action: "send",
  });
});

test("a 2am text is held until the window opens, not answered at 2am", () => {
  const twoAmEst = new Date("2026-11-27T07:00:00Z");
  const d = decideAiSendTiming({ now: twoAmEst, sendingWindow: nineToSix, timeZone: ny, waitingSince: twoAmEst });
  assert.equal(d.action, "hold");
  assert.equal(d.reason, "outside_sending_window");
  // 9am EST on the same day.
  assert.equal(d.until.toISOString(), "2026-11-27T14:00:00Z".replace("Z", ".000Z"));
});

test("an evening text waits overnight rather than being dropped", () => {
  // 7pm EST, one hour after the window shut.
  const sevenPmEst = new Date("2026-11-27T00:00:00Z");
  const d = decideAiSendTiming({ now: sevenPmEst, sendingWindow: nineToSix, timeZone: ny, waitingSince: sevenPmEst });
  assert.equal(d.action, "hold");
  // 9am EST the next morning, 14 hours later — well inside the cap.
  assert.equal(d.until.toISOString(), "2026-11-27T14:00:00.000Z");
  assert.ok(d.until.getTime() - sevenPmEst.getTime() < MAX_HOLD_MS);
});

test("a job waiting longer than the cap is dropped, not answered late", () => {
  const now = new Date("2026-11-27T07:00:00Z");
  const twoDaysEarlier = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  const d = decideAiSendTiming({ now, sendingWindow: nineToSix, timeZone: ny, waitingSince: twoDaysEarlier });
  assert.equal(d.action, "drop");
  assert.equal(d.reason, "outside_sending_window_expired");
});

test("the cap is not applied while the window is open", () => {
  const now = new Date("2026-11-27T15:00:00Z"); // 10am EST
  const longAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
  assert.equal(
    decideAiSendTiming({ now, sendingWindow: nineToSix, timeZone: ny, waitingSince: longAgo }).action,
    "send"
  );
});

test("a 24-hour window always sends", () => {
  const threeAm = new Date("2026-11-27T08:00:00Z");
  const allDay = { startHour: 0, endHour: 0 };
  assert.equal(
    decideAiSendTiming({ now: threeAm, sendingWindow: allDay, timeZone: ny, waitingSince: threeAm }).action,
    "send"
  );
});

test("an overnight window holds during the day, not at night", () => {
  const night = { startHour: 21, endHour: 6 };
  const noonEst = new Date("2026-11-27T17:00:00Z");
  const d = decideAiSendTiming({ now: noonEst, sendingWindow: night, timeZone: ny, waitingSince: noonEst });
  assert.equal(d.action, "hold");
  assert.equal(d.until.toISOString(), "2026-11-28T02:00:00.000Z"); // 9pm EST

  const elevenPmEst = new Date("2026-11-28T04:00:00Z");
  assert.equal(
    decideAiSendTiming({ now: elevenPmEst, sendingWindow: night, timeZone: ny, waitingSince: elevenPmEst }).action,
    "send"
  );
});

test("the window is read in the account zone, not the server's UTC clock", () => {
  // 2pm UTC is 9am in New York and 6am in Los Angeles.
  const t = new Date("2026-11-27T14:00:00Z");
  assert.equal(decideAiSendTiming({ now: t, sendingWindow: nineToSix, timeZone: ny, waitingSince: t }).action, "send");
  assert.equal(
    decideAiSendTiming({ now: t, sendingWindow: nineToSix, timeZone: "America/Los_Angeles", waitingSince: t }).action,
    "hold"
  );
});

test("nextWindowOpening crosses a DST change without drifting", () => {
  // US DST ends 2026-11-01. Saturday 31 Oct 8pm EDT -> opening is 9am EST.
  const beforeChange = new Date("2026-11-01T00:00:00Z");
  const opening = nextWindowOpening(beforeChange, nineToSix, ny);
  const hourThere = new Intl.DateTimeFormat("en-US", {
    timeZone: ny, hour: "numeric", hourCycle: "h23",
  }).format(opening);
  assert.equal(hourThere, "09");
});
