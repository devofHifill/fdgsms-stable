import { createContext, useContext } from "react";
import { DEFAULT_TIMEZONE } from "../utils/timezones";

// The account timezone (Settings -> Timezone), loaded once by TimezoneProvider
// and read by every page that shows a time. Kept apart from the provider
// component so this file exports no components and fast refresh stays happy.
export const TimezoneContext = createContext(DEFAULT_TIMEZONE);

// Falls back to the default rather than throwing: a page rendered outside the
// provider should show a sane time, not a blank screen.
export function useTimeZone() {
  return useContext(TimezoneContext) || DEFAULT_TIMEZONE;
}
