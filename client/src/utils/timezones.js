// Account timezone choices (Settings page) and how to show them.
export const DEFAULT_TIMEZONE = "America/New_York";

export const TIMEZONE_OPTIONS = [
  { value: "America/New_York", label: "Eastern (New York)" },
  { value: "America/Chicago", label: "Central (Chicago)" },
  { value: "America/Denver", label: "Mountain (Denver)" },
  { value: "America/Phoenix", label: "Arizona (Phoenix, no DST)" },
  { value: "America/Los_Angeles", label: "Pacific (Los Angeles)" },
  { value: "America/Anchorage", label: "Alaska (Anchorage)" },
  { value: "Pacific/Honolulu", label: "Hawaii (Honolulu)" },
  { value: "UTC", label: "UTC" },
];

// Fired by the Settings page after a save, so the on-screen clock follows.
export const SETTINGS_SAVED_EVENT = "fdgsms:settings-saved";

export function timezoneLabel(timeZone) {
  return TIMEZONE_OPTIONS.find((o) => o.value === timeZone)?.label || timeZone;
}

function format(date, timeZone, options) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(date);
  } catch {
    return "";
  }
}

// "Fri 5:40 AM"
export function clockText(date, timeZone) {
  return format(date, timeZone, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

// "EST" / "EDT" / "UTC"
export function zoneAbbreviation(date, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(date);
    return parts.find((p) => p.type === "timeZoneName")?.value || "";
  } catch {
    return "";
  }
}

// Used by the Settings page hint: "Thu 3:11 AM"
export function timeNowIn(timeZone) {
  return clockText(new Date(), timeZone);
}

// ---------------------------------------------------------------------------
// Shared date formatting (P23).
//
// Everything the user reads is rendered in the ACCOUNT timezone, not the
// browser's. The server evaluates the sending window, the daily cap and
// "today" in the account zone, so a time shown in the viewer's zone can be
// read as meaning something it does not — "next send at" on Enrollments being
// the sharpest case.
//
// Every helper takes the zone explicitly. Get it from useTimeZone().
// ---------------------------------------------------------------------------

// Guards every formatter: these take values straight from the API, which can
// be null, undefined or an unparseable string.
function toDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// "Apr 2, 2026, 5:40 PM" — the default for a timestamp shown on its own.
export function formatDateTime(value, timeZone, fallback = "-") {
  const d = toDate(value);
  if (!d) return fallback;
  return format(d, timeZone, {
    year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  }) || fallback;
}

// "Apr 2, 2026"
export function formatDate(value, timeZone, fallback = "-") {
  const d = toDate(value);
  if (!d) return fallback;
  return format(d, timeZone, { year: "numeric", month: "short", day: "numeric" }) || fallback;
}

// "5:40 PM"
export function formatTime(value, timeZone, fallback = "-") {
  const d = toDate(value);
  if (!d) return fallback;
  return format(d, timeZone, { hour: "numeric", minute: "2-digit" }) || fallback;
}

// With the zone spelled out: "Apr 2, 2026, 5:40 PM EDT". For anything whose
// zone is genuinely ambiguous to the reader — a moment the server will act on,
// or a card that also shows a UTC-based figure.
export function formatDateTimeWithZone(value, timeZone, fallback = "-") {
  const d = toDate(value);
  if (!d) return fallback;
  const text = formatDateTime(d, timeZone, "");
  if (!text) return fallback;
  const zone = zoneAbbreviation(d, timeZone);
  return zone ? `${text} ${zone}` : text;
}

// "5:40 PM EDT"
export function formatTimeWithZone(value, timeZone, fallback = "-") {
  const d = toDate(value);
  if (!d) return fallback;
  const text = formatTime(d, timeZone, "");
  if (!text) return fallback;
  const zone = zoneAbbreviation(d, timeZone);
  return zone ? `${text} ${zone}` : text;
}

// Calendar day in the account zone, as "2026-04-02". Comparing these is how to
// ask "same day?" without the browser's midnight getting a vote.
export function dayKey(value, timeZone) {
  const d = toDate(value);
  if (!d) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
