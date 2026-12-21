// When an AI reply is allowed to go out (P14).
//
// The sending window in Automation settings used to gate campaign sends only,
// so a contact who texted at 2am got an AI answer at 2am. These helpers let
// the AI worker apply the same window.
//
// Pure on purpose: no database, no clock of its own, so it can be unit tested.

import { isWithinSendingWindow } from "../../utils/timezone.js";

// A job held longer than this is dropped rather than answered. An overnight
// hold is the normal case and must survive — a text at 7pm against a 9–18
// window waits 14 hours — so this only catches jobs stranded by something
// larger, like AI being switched off over a weekend.
export const MAX_HOLD_MS = 24 * 60 * 60 * 1000;

// Longest we will search for the window to open again. A window that never
// opens would otherwise spin.
const MAX_LOOKAHEAD_HOURS = 48;

// The next instant the window is open. Windows are whole hours, so stepping
// hour by hour is exact, and asking isWithinSendingWindow each step keeps it
// right across a DST change rather than assuming a fixed offset.
export function nextWindowOpening(now, sendingWindow, timeZone) {
  const probe = new Date(now.getTime());
  probe.setUTCMinutes(0, 0, 0);

  for (let i = 0; i < MAX_LOOKAHEAD_HOURS; i += 1) {
    probe.setUTCHours(probe.getUTCHours() + 1);
    if (isWithinSendingWindow(probe, sendingWindow, timeZone)) {
      return new Date(probe.getTime());
    }
  }

  return null;
}

// What to do with a reply that is ready to send.
//   send → inside the window, go ahead
//   hold → outside it; try again at `until`, keeping the job pending
//   drop → outside it and waiting too long to still be worth answering
export function decideAiSendTiming({ now, sendingWindow, timeZone, waitingSince }) {
  if (isWithinSendingWindow(now, sendingWindow, timeZone)) {
    return { action: "send" };
  }

  const since = waitingSince ? new Date(waitingSince).getTime() : now.getTime();
  if (Number.isFinite(since) && now.getTime() - since > MAX_HOLD_MS) {
    return { action: "drop", reason: "outside_sending_window_expired" };
  }

  const until = nextWindowOpening(now, sendingWindow, timeZone);
  if (!until) {
    // No opening within the lookahead. Treat it as unanswerable rather than
    // holding a job nothing will ever release.
    return { action: "drop", reason: "sending_window_never_opens" };
  }

  return { action: "hold", until, reason: "outside_sending_window" };
}
