// twilioBalanceService.js -> campaign plan P13: stop sending before the
// Twilio account runs dry.
//
// Reading the balance is free (Twilio does not charge for the Balance
// resource), so this runs on the automation worker's slow sweep rather than
// on a schedule of its own.
//
// Pausing matches the undelivered auto-pause exactly — isActive false, a
// pausedReason the user can read, autoPausedAt, and a warn log — so a
// campaign stopped for either reason looks and resumes the same way. Like
// that one, there is NO auto-resume: topping up does not restart sending.
// Money running out is usually a surprise, and campaigns quietly restarting
// unattended is worse than having to switch them back on.
import Campaign from "../models/Campaign.js";
import AutomationSettings from "../models/AutomationSettings.js";
import { getTwilioClient } from "./twilioService.js";
import { createSystemLog } from "./systemLogService.js";
import {
  assessBalance,
  parseBalancePayload,
  formatMoney,
  DEFAULT_LOW_BALANCE_THRESHOLD,
} from "../utils/lowBalance.js";

export async function readTwilioBalance() {
  try {
    const client = await getTwilioClient();
    const payload = await client.balance.fetch();
    return parseBalancePayload(payload);
  } catch (error) {
    // Includes "Twilio is not configured" locally, where credentials are
    // deliberately blank. Returning ok:false means nothing is paused.
    return {
      ok: false,
      message: error?.message || "Could not read the Twilio balance",
    };
  }
}

export async function getLowBalanceSettings() {
  const s = await AutomationSettings.findOne({ key: "default" })
    .select("lowBalance")
    .lean();
  return {
    enabled: s?.lowBalance?.enabled !== false,
    threshold: Number.isFinite(Number(s?.lowBalance?.threshold))
      ? Number(s.lowBalance.threshold)
      : DEFAULT_LOW_BALANCE_THRESHOLD,
  };
}

// Returns { checked, pause, paused, balance, skipped }.
// `read` can be injected so the pause path is testable without Twilio.
export async function enforceLowBalance({ read = null } = {}) {
  const { enabled, threshold } = await getLowBalanceSettings();
  if (!enabled) return { checked: false, pause: false, paused: 0, skipped: "disabled" };

  const balanceRead = read || (await readTwilioBalance());
  const verdict = assessBalance({ enabled, read: balanceRead, threshold });

  if (!verdict.pause) {
    return {
      checked: true,
      pause: false,
      paused: 0,
      balance: balanceRead.ok ? balanceRead.balance : null,
      skipped: verdict.skipped,
    };
  }

  // Only campaigns that are actually on. With none on there is nothing to
  // pause and nothing to log, so a sweep every minute stays quiet instead of
  // repeating the same warning while the balance is low.
  const result = await Campaign.updateMany(
    { isActive: true },
    {
      $set: {
        isActive: false,
        pausedReason: verdict.reason,
        autoPausedAt: new Date(),
      },
    }
  );
  const paused = result.modifiedCount ?? 0;

  if (paused > 0) {
    await createSystemLog({
      level: "warn",
      category: "automation",
      event: "campaigns_paused_low_balance",
      message: `${verdict.reason} ${paused} campaign(s) paused.`,
      metadata: {
        balance: balanceRead.balance,
        currency: balanceRead.currency || "",
        threshold,
        campaignsPaused: paused,
        formatted: formatMoney(balanceRead.balance, balanceRead.currency),
      },
    });
  }

  return {
    checked: true,
    pause: true,
    paused,
    balance: balanceRead.balance,
    reason: verdict.reason,
  };
}
