// messageMediaController.js -> serve a picture from an inbound MMS (P6).
//
// GET /api/messages/:id/media/:index
//
// Twilio's media URLs need the account credentials, so the browser cannot load
// one directly. This fetches it with those credentials and passes it back to a
// signed-in user. Nothing is stored on our side: if the media is ever deleted
// at Twilio, the picture goes with it.

import mongoose from "mongoose";
import { Readable } from "node:stream";
import SMSMessage from "../models/SMSMessage.js";
import { getActiveTwilioConfig } from "../services/twilioService.js";
import { isTwilioMediaUrl, isDisplayableImage } from "../utils/inboundMedia.js";
import { createSystemLog } from "../services/systemLogService.js";

const FETCH_TIMEOUT_MS = 15000;

export async function getMessageMedia(req, res) {
  try {
    const { id, index } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid message id" });
    }

    const position = Number.parseInt(index, 10);
    if (!Number.isInteger(position) || position < 0) {
      return res.status(400).json({ message: "Invalid media index" });
    }

    const message = await SMSMessage.findById(id).select("media").lean();
    if (!message) return res.status(404).json({ message: "Message not found" });

    const item = message.media?.[position];
    if (!item?.url) return res.status(404).json({ message: "No media there" });

    // Checked again here, not only when it was stored. A URL that reached the
    // database some other way is still not a reason to fetch it.
    if (!isTwilioMediaUrl(item.url)) {
      await createSystemLog({
        level: "warn",
        category: "webhook",
        event: "media_url_rejected",
        message: "Refused to fetch message media from a non-Twilio URL",
        metadata: { messageId: id, index: position },
      });
      return res.status(400).json({ message: "Media is not available" });
    }

    const { accountSid, authToken } = await getActiveTwilioConfig();
    if (!accountSid || !authToken) {
      return res.status(503).json({ message: "Twilio is not configured" });
    }

    const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
    const upstream = await fetch(item.url, {
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!upstream.ok || !upstream.body) {
      return res
        .status(upstream.status === 404 ? 404 : 502)
        .json({ message: "Could not load the picture from Twilio" });
    }

    // Trust our own record for the type rather than whatever comes back, and
    // only ever show an image inline. Anything else downloads, so a contact
    // cannot get an SVG or an HTML file rendered inside our page.
    const contentType = item.contentType || upstream.headers.get("content-type") || "";
    const inline = isDisplayableImage(contentType);

    res.setHeader("Content-Type", inline ? contentType : "application/octet-stream");
    res.setHeader("Content-Disposition", inline ? "inline" : "attachment");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=3600");

    const length = upstream.headers.get("content-length");
    if (length) res.setHeader("Content-Length", length);

    Readable.fromWeb(upstream.body).pipe(res);
  } catch (error) {
    console.error("getMessageMedia error:", error);
    if (!res.headersSent) {
      res.status(500).json({ message: "Could not load the picture" });
    }
  }
}
