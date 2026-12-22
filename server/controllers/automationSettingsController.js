import AutomationSettings from "../models/AutomationSettings.js";
import {
  SELECTABLE_LINE_TYPES,
  DEFAULT_ALLOWED_LINE_TYPES,
  normalizeLineType,
} from "../services/phoneIntelligenceService.js";
import { isValidTimeZone } from "../utils/timezone.js";
import { parseGap, GAP_FLOOR_MS } from "../utils/campaignGap.js";
import { dayStart, countPlatformSentToday } from "../services/dailyLimitService.js";

export async function getAutomationSettings(req, res) {
  try {
    let item = await AutomationSettings.findOne({ key: "default" });

    if (!item) {
      item = await AutomationSettings.create({
        key: "default",
        enabled: true,
        sendingWindow: {
          startHour: 9,
          endHour: 18,
        },
        maxMessagesPerRun: 20,
        allowedLineTypes: DEFAULT_ALLOWED_LINE_TYPES,
      });
    }

    // Campaign plan C3: how many texts went out today (platform limit).
    const since = dayStart(new Date(), item.timezone);
    const todaySmsCount = await countPlatformSentToday(since);
    return res.status(200).json({ ...item.toObject(), todaySmsCount, todayStartsAt: since });
  } catch (error) {
    console.error("getAutomationSettings error:", error);
    return res.status(500).json({
      message: "Failed to fetch automation settings",
    });
  }
}

export async function updateAutomationSettings(req, res) {
  try {
    const {
      enabled,
      sendingWindow,
      timezone,
      maxMessagesPerRun,
      allowedLineTypes,
      autoPause,
      lowBalance,
      doNotTextList,
      minCampaignGap,
      platformDailySmsLimit,
      trimImportedFirstName,
    } = req.body;

    let item = await AutomationSettings.findOne({ key: "default" });

    if (!item) {
      item = new AutomationSettings({ key: "default" });
    }

    if (enabled !== undefined) {
      item.enabled = Boolean(enabled);
    }

    if (trimImportedFirstName !== undefined) {
      item.trimImportedFirstName = Boolean(trimImportedFirstName);
    }

    if (sendingWindow) {
      const startHour = Number(sendingWindow.startHour);
      const endHour = Number(sendingWindow.endHour);

      if (
        Number.isNaN(startHour) ||
        Number.isNaN(endHour) ||
        startHour < 0 ||
        startHour > 23 ||
        endHour < 0 ||
        endHour > 23
      ) {
        return res.status(400).json({
          message: "sendingWindow hours must be between 0 and 23",
        });
      }

      item.sendingWindow = {
        startHour,
        endHour,
      };
    }

    // Campaign plan C3 (Q4/Q12): platform daily SMS limit. Empty = no limit.
    if (platformDailySmsLimit !== undefined) {
      if (platformDailySmsLimit === null || platformDailySmsLimit === "") {
        item.platformDailySmsLimit = null;
      } else {
        const n = Number(platformDailySmsLimit);
        if (!Number.isInteger(n) || n < 1 || n > 1000000) {
          return res.status(400).json({
            message: "Platform daily SMS limit must be a whole number of at least 1, or empty for no limit",
          });
        }
        item.platformDailySmsLimit = n;
      }
    }

    // Campaign plan C2 (Q3b): minimum gap between campaign texts, ≥ 5 s.
    // Campaigns with a shorter gap use this minimum from now on.
    if (minCampaignGap !== undefined) {
      const checked = parseGap(minCampaignGap, { minMs: GAP_FLOOR_MS, label: "Minimum gap" });
      if (checked.error) {
        return res.status(400).json({ message: checked.error });
      }
      item.set("minCampaignGap", checked.gap);
    }

    // Campaign plan C1: auto-pause after N undelivered in a row (Q7b).
    if (lowBalance !== undefined) {
      const limit = Number(lowBalance?.threshold);
      if (
        lowBalance?.threshold !== undefined &&
        (!Number.isFinite(limit) || limit < 0 || limit > 100000)
      ) {
        return res
          .status(400)
          .json({ message: "Low-balance limit must be between 0 and 100000" });
      }
      if (lowBalance?.enabled !== undefined) {
        item.set("lowBalance.enabled", Boolean(lowBalance.enabled));
      }
      if (lowBalance?.threshold !== undefined) {
        item.set("lowBalance.threshold", limit);
      }
    }

    if (autoPause !== undefined) {
      const after = Number(autoPause?.afterUndeliveredInARow);
      if (autoPause?.afterUndeliveredInARow !== undefined && (!Number.isInteger(after) || after < 1 || after > 1000)) {
        return res.status(400).json({
          message: "Auto-pause needs a whole number of undelivered texts between 1 and 1000",
        });
      }
      if (autoPause?.enabled !== undefined) {
        item.set("autoPause.enabled", Boolean(autoPause.enabled));
      }
      if (autoPause?.afterUndeliveredInARow !== undefined) {
        item.set("autoPause.afterUndeliveredInARow", after);
      }
    }

    // Campaign plan C1: do-not-text list for manual texts / AI replies (Q8).
    if (doNotTextList !== undefined) {
      for (const kind of ["manual", "ai"]) {
        const value = doNotTextList?.[kind];
        if (value === undefined) continue;
        if (!["block", "warn"].includes(value)) {
          return res.status(400).json({
            message: `doNotTextList.${kind} must be "block" or "warn"`,
          });
        }
        item.set(`doNotTextList.${kind}`, value);
      }
    }

    if (timezone !== undefined) {
      const zone = String(timezone).trim();
      if (!isValidTimeZone(zone)) {
        return res.status(400).json({
          message: `Unknown timezone "${zone}". Use an IANA name like America/New_York.`,
        });
      }
      item.timezone = zone;
    }

    if (maxMessagesPerRun !== undefined) {
      const parsed = Number(maxMessagesPerRun);

      if (Number.isNaN(parsed) || parsed < 1) {
        return res.status(400).json({
          message: "maxMessagesPerRun must be at least 1",
        });
      }

      item.maxMessagesPerRun = parsed;
    }

    if (allowedLineTypes !== undefined) {
      if (!Array.isArray(allowedLineTypes)) {
        return res.status(400).json({
          message: "allowedLineTypes must be an array",
        });
      }

      // Normalize, keep only recognized types, and de-duplicate.
      const sanitized = [
        ...new Set(
          allowedLineTypes
            .map((type) => normalizeLineType(type))
            .filter((type) => SELECTABLE_LINE_TYPES.includes(type))
        ),
      ];

      item.allowedLineTypes = sanitized;
    }

    await item.save();

    return res.status(200).json({
      message: "Automation settings updated successfully",
      item,
    });
  } catch (error) {
    console.error("updateAutomationSettings error:", error);
    return res.status(500).json({
      message: "Failed to update automation settings",
    });
  }
}