import { test } from "node:test";
import assert from "node:assert/strict";
import {
  firstWordOf,
  isDerivedFullName,
  normalizeImportedName,
  applyNameEdit,
} from "../utils/contactNames.js";

// ---- P10: what an import may put in firstName

test("the example from the ticket: only the first word is the first name", () => {
  const out = normalizeImportedName({ firstName: "Mary Ann Fletcher" });
  assert.equal(out.firstName, "Mary");
  // The rest is not thrown away.
  assert.equal(out.fullName, "Mary Ann Fletcher");
});

test("the other example: a note after the name", () => {
  const out = normalizeImportedName({ firstName: "John (Owner)" });
  assert.equal(out.firstName, "John");
  assert.equal(out.fullName, "John (Owner)");
});

test("an ordinary first and last name is untouched", () => {
  const out = normalizeImportedName({ firstName: "Jane", lastName: "Doe" });
  assert.deepEqual(out, { firstName: "Jane", lastName: "Doe", fullName: "Jane Doe" });
});

test("a mapped full-name column still wins, as before", () => {
  const out = normalizeImportedName({
    firstName: "Mary Ann",
    lastName: "Fletcher",
    fullName: "Dr Mary Ann Fletcher",
  });
  assert.equal(out.firstName, "Mary");
  assert.equal(out.fullName, "Dr Mary Ann Fletcher");
});

test("running it twice changes nothing", () => {
  // The commit step re-runs this on rows the client sends back, so a second
  // pass must not shorten the full name to just the first word.
  const once = normalizeImportedName({ firstName: "Mary Ann Fletcher" });
  const twice = normalizeImportedName(once);
  assert.deepEqual(twice, once);
  assert.equal(twice.fullName, "Mary Ann Fletcher");
});

test("stray whitespace does not become a blank first name", () => {
  for (const [value, expected] of [
    ["   Mary   Ann   ", "Mary"],
    ["\tJohn\n", "John"],
    ["  ", ""],
    ["", ""],
  ]) {
    assert.equal(normalizeImportedName({ firstName: value }).firstName, expected, JSON.stringify(value));
  }
});

test("a hyphenated or apostrophed name stays whole", () => {
  assert.equal(firstWordOf("Mary-Ann Fletcher"), "Mary-Ann");
  assert.equal(firstWordOf("O'Brien Smith"), "O'Brien");
});

test("missing fields do not throw", () => {
  assert.deepEqual(normalizeImportedName(), { firstName: "", lastName: "", fullName: "" });
  assert.deepEqual(normalizeImportedName({}), { firstName: "", lastName: "", fullName: "" });
  assert.deepEqual(normalizeImportedName({ firstName: null, lastName: undefined }), {
    firstName: "",
    lastName: "",
    fullName: "",
  });
});

test("a full name alone is kept without inventing a first name", () => {
  const out = normalizeImportedName({ fullName: "Mary Ann Fletcher" });
  assert.equal(out.fullName, "Mary Ann Fletcher");
  assert.equal(out.firstName, "");
});

// ---- telling a derived full name from one of its own

test("a derived full name is recognised", () => {
  assert.equal(isDerivedFullName("Jane Doe", "Jane", "Doe"), true);
  assert.equal(isDerivedFullName("Jane", "Jane", ""), true);
  assert.equal(isDerivedFullName("Mary Ann Fletcher", "Mary", ""), false);
  assert.equal(isDerivedFullName("Dr Jane Doe", "Jane", "Doe"), false);
});

// ---- P9: what an edit may change

test("correcting a first name does what it says", () => {
  const out = applyNameEdit(
    { firstName: "Jhon", lastName: "Doe", fullName: "Jhon Doe" },
    { firstName: "John" }
  );
  assert.equal(out.firstName, "John");
  // The full name was derived, so it follows.
  assert.equal(out.fullName, "John Doe");
});

test("an edit does NOT apply the import's first-word rule", () => {
  // Someone typing "Mary Ann" means it; that rule is for spreadsheets.
  const out = applyNameEdit({ firstName: "Mary", lastName: "", fullName: "Mary" }, { firstName: "Mary Ann" });
  assert.equal(out.firstName, "Mary Ann");
});

test("a full name of its own is not overwritten by editing the first name", () => {
  // This is the P10 case: fullName is deliberately longer than first + last.
  // Recomputing it here would quietly destroy "Mary Ann Fletcher".
  const out = applyNameEdit(
    { firstName: "Mary", lastName: "", fullName: "Mary Ann Fletcher" },
    { firstName: "Marie" }
  );
  assert.equal(out.firstName, "Marie");
  assert.equal(out.fullName, "Mary Ann Fletcher");
});

test("the full name can still be set explicitly", () => {
  const out = applyNameEdit(
    { firstName: "Mary", lastName: "", fullName: "Mary Ann Fletcher" },
    { firstName: "Marie", fullName: "Marie Ann Fletcher" }
  );
  assert.deepEqual(out, { firstName: "Marie", lastName: "", fullName: "Marie Ann Fletcher" });
});

test("a field left out of the patch is left alone", () => {
  const current = { firstName: "Jane", lastName: "Doe", fullName: "Jane Doe" };
  assert.deepEqual(applyNameEdit(current, { lastName: "Roe" }), {
    firstName: "Jane",
    lastName: "Roe",
    fullName: "Jane Roe",
  });
  assert.deepEqual(applyNameEdit(current, {}), current);
});

test("an edit can clear the last name", () => {
  const out = applyNameEdit({ firstName: "Jane", lastName: "Doe", fullName: "Jane Doe" }, { lastName: "" });
  assert.equal(out.lastName, "");
  assert.equal(out.fullName, "Jane");
});

test("whitespace in an edit is tidied", () => {
  const out = applyNameEdit(
    { firstName: "Jane", lastName: "Doe", fullName: "Jane Doe" },
    { firstName: "  John   Paul  " }
  );
  assert.equal(out.firstName, "John Paul");
});
