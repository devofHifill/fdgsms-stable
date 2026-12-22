import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeEnrolledParam,
  buildContactListPipeline,
  readFacetResult,
  ENROLLED_VALUES,
} from "../utils/contactEnrollmentFilter.js";

const base = { isDeleted: false };
const pipe = (enrolled, extra = {}) =>
  buildContactListPipeline({ match: base, enrolled, skip: 0, limit: 10, ...extra });

const stage = (pipeline, name) => pipeline.find((s) => Object.keys(s)[0] === name);
const facetItems = (pipeline) => stage(pipeline, "$facet").$facet.items;

test("missing or empty means all", () => {
  for (const v of [undefined, null, "", "   ", "all"]) {
    assert.equal(normalizeEnrolledParam(v), "all");
  }
});

test("the spellings a URL might carry are accepted", () => {
  for (const v of ["yes", "YES", " Yes ", "true", "1", "enrolled"]) {
    assert.equal(normalizeEnrolledParam(v), "yes", v);
  }
  for (const v of ["no", "NO", " No ", "false", "0", "not-enrolled"]) {
    assert.equal(normalizeEnrolledParam(v), "no", v);
  }
});

test("anything else is rejected rather than silently treated as all", () => {
  // Returning "all" for junk would quietly show every contact when the user
  // asked for a subset, which looks like the filter is broken.
  for (const v of ["maybe", "none", "yes!", "{}", "null"]) {
    assert.equal(normalizeEnrolledParam(v), null, v);
  }
});

test("the three documented values round-trip", () => {
  for (const v of ENROLLED_VALUES) assert.equal(normalizeEnrolledParam(v), v);
});

test("all does no anti-join at all", () => {
  const p = pipe("all");
  assert.equal(stage(p, "$lookup"), undefined);
  assert.equal(p.filter((s) => s.$match).length, 1);
});

test("no matches only contacts with zero enrollments", () => {
  const p = pipe("no");
  const matches = p.filter((s) => s.$match);
  assert.deepEqual(matches[1].$match, { enrollmentHit: { $size: 0 } });
});

test("yes matches only contacts with at least one", () => {
  const p = pipe("yes");
  const matches = p.filter((s) => s.$match);
  assert.deepEqual(matches[1].$match, { "enrollmentHit.0": { $exists: true } });
});

test("the enrollment lookup stops at the first hit", () => {
  // Without $limit 1 this pulls every enrollment row a contact has; live has
  // ~56,700 of them.
  const lookup = stage(pipe("no"), "$lookup").$lookup;
  assert.equal(lookup.from, "enrollments");
  assert.ok(lookup.pipeline.some((s) => s.$limit === 1));
});

test("the lookup is correlated on contactId", () => {
  const lookup = stage(pipe("no"), "$lookup").$lookup;
  assert.deepEqual(lookup.let, { contactId: "$_id" });
  assert.deepEqual(lookup.pipeline[0].$match.$expr, {
    $eq: ["$contactId", "$$contactId"],
  });
});

test("the base filter is applied before the anti-join", () => {
  // Deleted contacts must not be probed against enrollments at all.
  const p = pipe("no");
  assert.deepEqual(p[0].$match, base);
  assert.ok(p.indexOf(stage(p, "$lookup")) > 0);
});

test("the upload-batch lookup runs after paging, not before", () => {
  // Otherwise it joins the whole collection to show ten rows.
  const items = facetItems(pipe("no"));
  const limitAt = items.findIndex((s) => "$limit" in s);
  const batchAt = items.findIndex((s) => s.$lookup?.from === "uploadbatches");
  assert.ok(limitAt >= 0 && batchAt > limitAt, `limit ${limitAt}, batch ${batchAt}`);
});

test("paging and sorting are inside the facet, in order", () => {
  const items = facetItems(pipe("no", { skip: 40, limit: 20 }));
  const names = items.map((s) => Object.keys(s)[0]);
  assert.deepEqual(names.slice(0, 3), ["$sort", "$skip", "$limit"]);
  assert.equal(items[1].$skip, 40);
  assert.equal(items[2].$limit, 20);
});

test("the helper column is not returned to the client", () => {
  const items = facetItems(pipe("no"));
  const project = items.find((s) => s.$project);
  assert.deepEqual(project.$project, { enrollmentHit: 0 });
});

test("uploadBatch comes back as one object, not an array", () => {
  const items = facetItems(pipe("no"));
  const added = items.find((s) => s.$addFields);
  assert.deepEqual(added.$addFields.uploadBatch, { $arrayElemAt: ["$uploadBatch", 0] });
});

test("rows and total come from a single pass", () => {
  // Two separate aggregations would pay for the anti-join twice.
  const p = pipe("no");
  assert.equal(p.filter((s) => s.$facet).length, 1);
  assert.ok(stage(p, "$facet").$facet.total);
});

test("an empty result reads as zero, not undefined", () => {
  assert.deepEqual(readFacetResult([{ items: [], total: [] }]), { items: [], total: 0 });
  assert.deepEqual(readFacetResult([]), { items: [], total: 0 });
  assert.deepEqual(readFacetResult(null), { items: [], total: 0 });
});

test("a populated result is read straight through", () => {
  const out = readFacetResult([{ items: [{ _id: "a" }], total: [{ value: 7 }] }]);
  assert.equal(out.total, 7);
  assert.equal(out.items.length, 1);
});
