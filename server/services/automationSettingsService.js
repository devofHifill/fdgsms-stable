// The single automation settings document, created on first use.
//
// Lived inside automationWorker until the AI worker needed the same sending
// window (P14). Importing one worker from another would have been the wrong
// shape, so it moved here.

import AutomationSettings from "../models/AutomationSettings.js";

export async function getAutomationSettings() {
  let settings = await AutomationSettings.findOne({ key: "default" });

  if (!settings) {
    settings = await AutomationSettings.create({
      key: "default",
      enabled: true,
      sendingWindow: {
        startHour: 9,
        endHour: 18,
      },
      maxMessagesPerRun: 20,
    });
  }

  return settings;
}
