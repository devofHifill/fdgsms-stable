// Run with: npm --prefix client test
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkifyParts, trimUrlTail, hrefFor, hasLink } from "./linkify.js";

const links = (text) => linkifyParts(text).filter((p) => p.type === "link");
const rebuild = (text) => linkifyParts(text).map((p) => p.value).join("");

test("plain text has no links and is returned whole", () => {
  const text = "Thanks, talk tomorrow.";
  assert.deepEqual(linkifyParts(text), [{ type: "text", value: text }]);
  assert.equal(hasLink(text), false);
});

test("empty input gives nothing", () => {
  for (const value of ["", null, undefined, 42]) {
    assert.deepEqual(linkifyParts(value), []);
  }
});

test("http and https links are found", () => {
  assert.deepEqual(
    links("see http://a.com and https://b.com").map((l) => l.value),
    ["http://a.com", "https://b.com"]
  );
});

test("a www link is found and gets a scheme", () => {
  const [link] = links("go to www.example.com now");
  assert.equal(link.value, "www.example.com");
  assert.equal(link.href, "https://www.example.com");
});

test("a sentence's full stop is not part of the link", () => {
  const [link] = links("Book here: https://example.com/book.");
  assert.equal(link.value, "https://example.com/book");
});

test("other trailing punctuation is left out too", () => {
  for (const [text, expected] of [
    ["Is it https://example.com?", "https://example.com"],
    ["Wow https://example.com!", "https://example.com"],
    ["https://example.com, then call", "https://example.com"],
    ['"https://example.com"', "https://example.com"],
    ["https://example.com;", "https://example.com"],
  ]) {
    assert.equal(links(text)[0].value, expected, text);
  }
});

test("a closing bracket that belongs to the URL is kept", () => {
  const [link] = links("(see https://en.wikipedia.org/wiki/Foo_(bar))");
  assert.equal(link.value, "https://en.wikipedia.org/wiki/Foo_(bar)");
});

test("the text is never altered, only split", () => {
  for (const text of [
    "Visit https://example.com. Then reply YES",
    "www.a.com and www.b.com",
    "no links at all",
    "trailing https://example.com",
    "(https://example.com)",
  ]) {
    assert.equal(rebuild(text), text, text);
  }
});

test("two links in one message are both found", () => {
  // The second one is the regression: a shared /g regex keeps lastIndex
  // between calls and would skip it.
  const text = "First https://one.com then https://two.com";
  assert.deepEqual(links(text).map((l) => l.value), ["https://one.com", "https://two.com"]);
  assert.deepEqual(links(text).map((l) => l.value), ["https://one.com", "https://two.com"]);
});

test("a link at the very start and very end is found", () => {
  assert.equal(links("https://start.com is first")[0].value, "https://start.com");
  assert.equal(links("last is https://end.com")[0].value, "https://end.com");
});

test("dangerous schemes are not linked", () => {
  for (const text of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "vbscript:msgbox(1)",
  ]) {
    assert.deepEqual(links(text), [], text);
  }
});

test("a scheme hidden inside a link is still only http or https", () => {
  // The match starts at https://, so the href can only ever be http(s).
  for (const link of links("https://example.com/?next=javascript:alert(1)")) {
    assert.match(link.href, /^https?:\/\//);
  }
});

test("a full stop between words is not a link", () => {
  assert.deepEqual(links("Thanks.Call me back"), []);
  assert.deepEqual(links("Mr. Smith said no"), []);
});

test("query strings and fragments survive", () => {
  const [link] = links("https://example.com/a?b=1&c=2#top please");
  assert.equal(link.value, "https://example.com/a?b=1&c=2#top");
});

test("hrefFor only prefixes when there is no scheme", () => {
  assert.equal(hrefFor("https://a.com"), "https://a.com");
  assert.equal(hrefFor("HTTP://a.com"), "HTTP://a.com");
  assert.equal(hrefFor("www.a.com"), "https://www.a.com");
});

test("trimUrlTail does not eat the whole string", () => {
  assert.equal(trimUrlTail("..."), "");
  assert.equal(trimUrlTail("https://a.com"), "https://a.com");
});
