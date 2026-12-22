// linkify.js -> find URLs in message text (P6).
//
// Splitting only. The caller builds React elements from the parts, so the text
// is still rendered as text and never as HTML: there is no innerHTML anywhere
// in this path, and nothing a contact texts us can become markup.
//
// Only http://, https:// and www. are matched. That is deliberate: matching
// bare domains turns "Thanks.Call me" into a link, and matching any scheme
// would let a contact send javascript: or data: and have it rendered as a
// clickable link.

const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;

// Punctuation that ends a sentence rather than a URL.
const TRAILING = ".,;:!?\"'\u2019\u201d";

// "Visit https://example.com." -> the full stop is not part of the link.
// "(see https://en.wikipedia.org/wiki/Foo_(bar))" -> the inner ) is.
export function trimUrlTail(url) {
  let out = url;
  while (out.length > 0) {
    const last = out[out.length - 1];

    if (TRAILING.includes(last)) {
      out = out.slice(0, -1);
      continue;
    }
    if (last === "]" || last === "}") {
      out = out.slice(0, -1);
      continue;
    }
    if (last === ")") {
      const opens = (out.match(/\(/g) || []).length;
      const closes = (out.match(/\)/g) || []).length;
      if (closes > opens) {
        out = out.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return out;
}

// A www. link has no scheme; the browser would read a bare one as a relative
// path and send the reader to fdgsms.../www.example.com.
export function hrefFor(url) {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

// [{ type: "text", value }, { type: "link", value, href }, ...]
// Always returns the original text in order, so joining the values gives the
// input back unchanged.
export function linkifyParts(text) {
  const source = typeof text === "string" ? text : "";
  if (!source) return [];

  const parts = [];
  let cursor = 0;

  // The regex is recreated per call: a shared /g regex carries lastIndex
  // between calls and would skip matches on every other message.
  const pattern = new RegExp(URL_PATTERN.source, "gi");
  let match = pattern.exec(source);

  while (match) {
    const url = trimUrlTail(match[0]);

    // Nothing left after trimming (e.g. "www..."): treat it as plain text.
    if (!url) {
      match = pattern.exec(source);
      continue;
    }

    if (match.index > cursor) {
      parts.push({ type: "text", value: source.slice(cursor, match.index) });
    }
    parts.push({ type: "link", value: url, href: hrefFor(url) });
    cursor = match.index + url.length;

    // Carry on from the end of the trimmed URL, so punctuation we gave back
    // is not skipped over.
    pattern.lastIndex = cursor;
    match = pattern.exec(source);
  }

  if (cursor < source.length) {
    parts.push({ type: "text", value: source.slice(cursor) });
  }
  return parts;
}

export function hasLink(text) {
  return linkifyParts(text).some((p) => p.type === "link");
}
