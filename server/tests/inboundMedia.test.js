import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseInboundMedia,
  isTwilioMediaUrl,
  isDisplayableImage,
  mediaPreviewText,
  MAX_MEDIA,
} from "../utils/inboundMedia.js";

const TW = "https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1";

const webhook = (count, extra = {}) => {
  const body = { NumMedia: String(count) };
  for (let i = 0; i < count; i += 1) {
    body[`MediaUrl${i}`] = `${TW}${i}`;
    body[`MediaContentType${i}`] = "image/jpeg";
  }
  return { ...body, ...extra };
};

// ---- what arrives from Twilio

test("a text with no media gives an empty list", () => {
  assert.deepEqual(parseInboundMedia({ Body: "hello" }), []);
  assert.deepEqual(parseInboundMedia({ NumMedia: "0" }), []);
  assert.deepEqual(parseInboundMedia({}), []);
  assert.deepEqual(parseInboundMedia(), []);
});

test("one picture is read with its content type", () => {
  const media = parseInboundMedia(webhook(1));
  assert.equal(media.length, 1);
  assert.equal(media[0].url, `${TW}0`);
  assert.equal(media[0].contentType, "image/jpeg");
});

test("several pictures keep their order", () => {
  const media = parseInboundMedia(webhook(3));
  assert.deepEqual(media.map((m) => m.url), [`${TW}0`, `${TW}1`, `${TW}2`]);
});

test("a webhook claiming far more media than Twilio allows is capped", () => {
  const body = webhook(MAX_MEDIA);
  body.NumMedia = "100000";
  const media = parseInboundMedia(body);
  assert.equal(media.length, MAX_MEDIA);
});

test("a nonsense NumMedia is ignored rather than throwing", () => {
  for (const value of ["", "abc", "-3", null, undefined, {}]) {
    assert.deepEqual(parseInboundMedia({ NumMedia: value }), [], String(value));
  }
});

test("a gap in the numbering drops only the missing one", () => {
  const body = webhook(3);
  delete body.MediaUrl1;
  const media = parseInboundMedia(body);
  assert.deepEqual(media.map((m) => m.url), [`${TW}0`, `${TW}2`]);
});

test("a content type that is missing does not lose the picture", () => {
  const body = webhook(1);
  delete body.MediaContentType0;
  const media = parseInboundMedia(body);
  assert.equal(media.length, 1);
  assert.equal(media[0].contentType, "");
});

// ---- the URL guard: this is what stops the proxy fetching anything else

test("only Twilio's own https URLs are accepted", () => {
  assert.equal(isTwilioMediaUrl(TW), true);
  assert.equal(isTwilioMediaUrl("https://media.twilio.com/x"), true);
  assert.equal(isTwilioMediaUrl("https://twilio.com/x"), true);
});

test("another host is refused, however it is dressed up", () => {
  for (const url of [
    "https://evil.example/x",
    // userinfo: the hostname here is evil.example, not api.twilio.com
    "https://api.twilio.com@evil.example/x",
    "https://api.twilio.com.evil.example/x",
    "https://nottwilio.com/x",
    "https://127.0.0.1/x",
    "https://169.254.169.254/latest/meta-data/",
    "https://localhost:4101/api/contacts",
  ]) {
    assert.equal(isTwilioMediaUrl(url), false, url);
  }
});

test("a non-https scheme is refused", () => {
  for (const url of [
    "http://api.twilio.com/x",
    "file:///etc/passwd",
    "ftp://api.twilio.com/x",
    "gopher://api.twilio.com/x",
  ]) {
    assert.equal(isTwilioMediaUrl(url), false, url);
  }
});

test("rubbish in place of a URL is refused, not thrown on", () => {
  for (const url of ["", "not a url", null, undefined, 42, {}]) {
    assert.equal(isTwilioMediaUrl(url), false, String(url));
  }
});

test("a webhook media URL pointing somewhere else is never stored", () => {
  const body = {
    NumMedia: "2",
    MediaUrl0: "https://evil.example/payload.png",
    MediaContentType0: "image/png",
    MediaUrl1: `${TW}1`,
    MediaContentType1: "image/png",
  };
  const media = parseInboundMedia(body);
  assert.deepEqual(media.map((m) => m.url), [`${TW}1`]);
});

// ---- what may be shown inline

test("only the four safe image types display inline", () => {
  for (const type of ["image/jpeg", "image/png", "image/gif", "image/webp"]) {
    assert.equal(isDisplayableImage(type), true, type);
  }
  for (const type of [
    "image/svg+xml", // scriptable
    "text/html",
    "application/pdf",
    "text/vcard",
    "",
    null,
  ]) {
    assert.equal(isDisplayableImage(type), false, String(type));
  }
});

test("a content type with a charset still matches", () => {
  assert.equal(isDisplayableImage("image/jpeg; charset=utf-8"), true);
  assert.equal(isDisplayableImage("IMAGE/JPEG"), true);
});

// ---- the conversation list preview

test("the preview line says what came through", () => {
  const img = { contentType: "image/jpeg" };
  const pdf = { contentType: "application/pdf" };
  assert.equal(mediaPreviewText([]), "");
  assert.equal(mediaPreviewText([img]), "[photo]");
  assert.equal(mediaPreviewText([img, img]), "[2 photos]");
  assert.equal(mediaPreviewText([pdf]), "[attachment]");
  assert.equal(mediaPreviewText([img, pdf]), "[2 attachments]");
});
