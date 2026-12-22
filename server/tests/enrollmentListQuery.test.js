// Run with: node --test "tests/*.test.js"
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildEnrollmentQuery,
  contactSearchFilter,
  ENROLLMENT_STATUSES,
  CONTACT_MATCH_CAP,
} from "../services/enrollmentListQuery.js";

test("no filters means no query, so the list is unchanged", () => {
  assert.deepEqual(buildEnrollmentQuery(), {});
  assert.deepEqual(buildEnrollmentQuery({}), {});
  assert.deepEqual(buildEnrollmentQuery({ status: "", search: "" }), {});
});

test('"all" is not a status', () => {
  assert.deepEqual(buildEnrollmentQuery({ status: "all" }), {});
});

test("every status on the model is accepted", () => {
  for (const status of ENROLLMENT_STATUSES) {
    assert.deepEqual(buildEnrollmentQuery({ status }), { status });
  }
});

test("an unknown status is ignored, not passed to Mongo", () => {
  // Passing it through would return an empty page that reads as real data.
  for (const status of ["garbage", "ACTIVE", "$ne", "deleted", "act"]) {
    assert.deepEqual(buildEnrollmentQuery({ status }), {});
  }
});

test("a status with stray whitespace still works", () => {
  assert.deepEqual(buildEnrollmentQuery({ status: " active " }), {
    status: "active",
  });
});

test("a search with no matching contacts matches nothing, not everything", () => {
  // The trap: setting contactId only when ids were found turns "nobody by
  // that name" into the full 56,711-row list.
  const query = buildEnrollmentQuery({ search: "nobody", contactIds: [] });
  assert.deepEqual(query, { contactId: { $in: [] } });

  const missing = buildEnrollmentQuery({ search: "nobody" });
  assert.deepEqual(missing, { contactId: { $in: [] } });
});

test("a search filters on the contacts it matched", () => {
  const ids = ["a1", "b2", "c3"];
  assert.deepEqual(buildEnrollmentQuery({ search: "mary", contactIds: ids }), {
    contactId: { $in: ids },
  });
});

test("a blank search is no search at all", () => {
  assert.deepEqual(buildEnrollmentQuery({ search: "   ", contactIds: [] }), {});
  assert.equal(contactSearchFilter("   "), null);
  assert.equal(contactSearchFilter(""), null);
  assert.equal(contactSearchFilter(), null);
});

test("status and search combine", () => {
  const query = buildEnrollmentQuery({
    status: "paused",
    search: "mary",
    contactIds: ["a1"],
  });
  assert.deepEqual(query, { status: "paused", contactId: { $in: ["a1"] } });
});

test("search covers the same contact fields as the Contacts page", () => {
  const filter = contactSearchFilter("mary");
  const fields = filter.$or.map((clause) => Object.keys(clause)[0]);
  assert.deepEqual(fields, [
    "firstName",
    "lastName",
    "fullName",
    "email",
    "phone",
    "normalizedPhone",
  ]);
});

test("search is case-insensitive and matches partially", () => {
  const regex = contactSearchFilter("Mary").$or[0].firstName;
  assert.ok(regex.test("mary ann"));
  assert.ok(regex.test("ROSEMARY"));
});

test("regex characters in a search are literal", () => {
  // "a+b" must not match "aab", and "(" must not throw.
  assert.equal(contactSearchFilter("a+b").$or[0].firstName.test("aab"), false);
  assert.ok(contactSearchFilter("a+b").$or[0].firstName.test("a+b"));
  assert.ok(contactSearchFilter("(").$or[2].fullName.test("John (Owner)"));
});

test("a phone search matches the stored formats", () => {
  const filter = contactSearchFilter("5551234");
  const normalized = filter.$or[5].normalizedPhone;
  assert.ok(normalized.test("+15551234567"));
});

test("soft-deleted contacts stay searchable", () => {
  // The unfiltered list shows enrollments whose contact was soft-deleted by a
  // campaign Stop, so a search must find them too.
  const filter = contactSearchFilter("mary");
  assert.equal("isDeleted" in filter, false);
  assert.equal(
    filter.$or.some((clause) => "isDeleted" in clause),
    false
  );
});

test("the contact match cap is a real bound", () => {
  assert.ok(Number.isInteger(CONTACT_MATCH_CAP));
  assert.ok(CONTACT_MATCH_CAP > 0);
});
