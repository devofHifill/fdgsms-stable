// enrollmentListQuery.js -> filters for the Enrollments list (P7)
//
// Pulled out of the controller so the filter rules can be tested without a
// database. The list is the only way to find one contact's enrollment among
// 56,711 rows, so "no matches" has to mean no matches, not "everything".

import { escapeRegex } from "../utils/regex.js";

// Mirrors the enum on Enrollment.status. An unknown value is ignored rather
// than passed through to Mongo, where `?status=garbage` silently returns an
// empty page that looks like real data.
export const ENROLLMENT_STATUSES = [
  "active",
  "paused",
  "completed",
  "stopped",
  "replied",
  "failed",
];

// A search is for finding someone, not for browsing. Anything matching more
// contacts than this is the latter, and an unbounded $in of ObjectIds is a
// query megabytes wide. The caller reports when the cap was reached, so a
// truncated result is never presented as a complete one.
export const CONTACT_MATCH_CAP = 5000;

// The contact-side half of the search: the same fields the Contacts page
// searches (contactController.getContacts), so one term behaves the same on
// both pages.
//
// Deliberately NOT filtered by `isDeleted`. The unfiltered enrollment list
// shows rows whose contact was soft-deleted (a campaign Stop does that), so
// excluding them here would make a search fail to find a row that is plainly
// visible when you scroll to it.
export function contactSearchFilter(search) {
  const term = String(search || "").trim();
  if (!term) return null;

  const regex = new RegExp(escapeRegex(term), "i");

  return {
    $or: [
      { firstName: regex },
      { lastName: regex },
      { fullName: regex },
      { email: regex },
      { phone: regex },
      { normalizedPhone: regex },
    ],
  };
}

// Builds the Enrollment query from the request's filters.
//
// `contactIds` is the result of searching contacts with contactSearchFilter.
// When a search is active the contactId clause is ALWAYS set, even to an empty
// list: `$in: []` matches nothing, which is the honest answer. Setting it only
// when ids were found would turn "nobody by that name" into "here is all
// 56,711 of them".
export function buildEnrollmentQuery({ status, search, contactIds } = {}) {
  const query = {};

  const wanted = String(status || "").trim();
  if (wanted && wanted !== "all" && ENROLLMENT_STATUSES.includes(wanted)) {
    query.status = wanted;
  }

  if (String(search || "").trim()) {
    query.contactId = { $in: contactIds || [] };
  }

  return query;
}
