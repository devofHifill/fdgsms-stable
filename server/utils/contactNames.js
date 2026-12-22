// contactNames.js -> the first name that goes out in texts (P10 and P9).
//
// Campaign steps greet a contact by firstName, so whatever lands in that field
// is read by a real person. Two rules live here: what an import is allowed to
// put there, and what an edit is allowed to change.

const squash = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

export function firstWordOf(value) {
  return squash(value).split(" ")[0] || "";
}

// True when a stored fullName looks like it was built from first + last rather
// than coming from a full-name column of its own. It decides whether an edit
// may recompute it: see applyNameEdit.
export function isDerivedFullName(fullName, firstName, lastName) {
  const derived = `${squash(firstName)} ${squash(lastName)}`.trim();
  return squash(fullName) === derived;
}

// P10. "Mary Ann Fletcher" in the first-name column becomes firstName "Mary",
// with the rest kept on fullName so nothing is lost.
//
// Idempotent, which matters: the commit step re-runs this on rows the preview
// step already processed, and those rows come back from the client rather than
// from the batch we stored.
//
// trimFirstName is the trimImportedFirstName setting. Off, an import keeps the
// first-name column exactly as it came, which is how it behaved before P10.
// The full name is built the same way either way.
export function normalizeImportedName(row = {}, { trimFirstName = true } = {}) {
  const first = squash(row.firstName);
  const last = squash(row.lastName);
  const explicitFull = squash(row.fullName);

  return {
    firstName: trimFirstName ? firstWordOf(first) : first,
    lastName: last,
    // A mapped full-name column wins, exactly as before. Otherwise the whole
    // of the first-name field is kept here, not just its first word.
    fullName: explicitFull || `${first} ${last}`.trim(),
  };
}

// P9. What a person typed is taken as typed: the first-word rule is for
// imports, not for someone correcting a name by hand, who may well mean
// "Mary Ann".
//
// fullName is recomputed only when it was derived in the first place.
// After P10 most contacts have a fullName that is deliberately longer than
// first + last, and recomputing would quietly throw that away.
export function applyNameEdit(current = {}, patch = {}) {
  const next = {
    firstName: "firstName" in patch ? squash(patch.firstName) : squash(current.firstName),
    lastName: "lastName" in patch ? squash(patch.lastName) : squash(current.lastName),
  };

  if ("fullName" in patch) {
    next.fullName = squash(patch.fullName);
  } else if (isDerivedFullName(current.fullName, current.firstName, current.lastName)) {
    next.fullName = `${next.firstName} ${next.lastName}`.trim();
  } else {
    next.fullName = squash(current.fullName);
  }

  return next;
}
