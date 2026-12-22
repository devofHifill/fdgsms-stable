// inboundMedia.js -> the media on an inbound MMS (P6).
//
// Twilio posts pictures as NumMedia plus MediaUrl0..N and MediaContentType0..N.
// We keep the URL rather than the file: the picture is served back through
// /api/messages/:id/media/:index, which fetches it from Twilio with the
// account credentials. Nothing is written to disk.

// Twilio's own limit is 10 per message. Capping the loop means a webhook
// claiming NumMedia=100000 cannot make us build a huge array.
export const MAX_MEDIA = 10;

// What the inbox will show inline. Anything else is served as a download, so
// a contact cannot get an SVG or an HTML file rendered in our page.
export const INLINE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export function isDisplayableImage(contentType) {
  return INLINE_IMAGE_TYPES.includes(String(contentType || "").toLowerCase().split(";")[0].trim());
}

// Only ever fetch from Twilio. The URL is checked here, when it is stored, and
// again before each fetch: a stored record is not a reason to trust it, and
// without this check a bad MediaUrl would turn the proxy into an open door to
// anything our server can reach, internal addresses included.
export function isTwilioMediaUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || ""));
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  // "https://api.twilio.com@evil.example" parses with hostname evil.example,
  // so comparing the hostname (not the string) is what makes this safe.
  return parsed.hostname === "twilio.com" || parsed.hostname.endsWith(".twilio.com");
}

export function parseInboundMedia(body = {}) {
  const claimed = Number.parseInt(body.NumMedia, 10);
  if (!Number.isFinite(claimed) || claimed <= 0) return [];

  const count = Math.min(claimed, MAX_MEDIA);
  const media = [];

  for (let i = 0; i < count; i += 1) {
    const url = String(body[`MediaUrl${i}`] || "").trim();
    if (!isTwilioMediaUrl(url)) continue;
    media.push({
      url,
      contentType: String(body[`MediaContentType${i}`] || "").trim().toLowerCase(),
    });
  }

  return media;
}

// What the conversation list shows for a picture with no caption. Without it
// the row's preview line is blank and the conversation looks empty.
export function mediaPreviewText(media = []) {
  const count = media.length;
  if (!count) return "";
  const allImages = media.every((m) => isDisplayableImage(m.contentType));
  const noun = allImages ? "photo" : "attachment";
  return count === 1 ? `[${noun}]` : `[${count} ${noun}s]`;
}
