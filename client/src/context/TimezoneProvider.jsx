import { useEffect, useState } from "react";
import { apiFetch } from "../services/api";
import { DEFAULT_TIMEZONE, SETTINGS_SAVED_EVENT } from "../utils/timezones";
import { TimezoneContext } from "./TimezoneContext";

// Loads the account timezone once for the whole signed-in app. It sits inside
// ProtectedRoute because /settings needs auth, and above the pages because
// each page renders its own <AppLayout>, which would otherwise put the value
// out of reach of the page's own body.
export default function TimezoneProvider({ children }) {
  const [timeZone, setTimeZone] = useState(DEFAULT_TIMEZONE);

  useEffect(() => {
    let alive = true;

    apiFetch("/settings")
      .then((s) => {
        if (alive && s?.timezone) setTimeZone(s.timezone);
      })
      .catch(() => {
        /* keep the default; a missing setting must not blank out every time */
      });

    // The Settings page fires this after a save, so times update without a reload.
    function onSaved(e) {
      if (e?.detail?.timezone) setTimeZone(e.detail.timezone);
    }
    window.addEventListener(SETTINGS_SAVED_EVENT, onSaved);

    return () => {
      alive = false;
      window.removeEventListener(SETTINGS_SAVED_EVENT, onSaved);
    };
  }, []);

  return <TimezoneContext.Provider value={timeZone}>{children}</TimezoneContext.Provider>;
}
