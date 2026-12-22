// Campaign plan C7: Twilio spend today / this month (whole account).
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../services/api";
import { useTimeZone } from "../context/TimezoneContext";
import { formatTimeWithZone } from "../utils/timezones";

function money(value, unit = "USD") {
  const n = Number(value) || 0;
  // Four decimals only where two would round a real charge down to $0.00 (a
  // per-text price is about $0.0083). Anything a cent or more reads as money:
  // before P1 the threshold was $1, which showed a remainder of 80 cents as
  // "$0.8000" next to "$1.20". Math.abs so a credit formats the same way.
  const digits = Math.abs(n) > 0 && Math.abs(n) < 0.01 ? 4 : 2;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency", currency: unit || "USD", minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(n);
  } catch {
    return `${n.toFixed(digits)} ${unit}`;
  }
}

function Period({ title, data }) {
  if (!data) return null;
  return (
    <div className="spend-period">
      <div className="spend-head">
        <span>{title}</span>
        <strong>{money(data.total, data.unit)}</strong>
      </div>
      <dl className="spend-lines">
        {data.lines.map((l) => (
          <div key={l.key}>
            <dt>
              {l.label}
              {l.count ? <small> · {Number(l.count).toLocaleString()}</small> : null}
            </dt>
            <dd>{money(l.price, data.unit)}</dd>
          </div>
        ))}
        {data.other ? (
          <div>
            <dt>{data.otherBreakdown ? "Other" : "Other (fees, calls, etc.)"}</dt>
            <dd>{money(data.other, data.unit)}</dd>
          </div>
        ) : null}
        {/* P1: what "Other" is made of, when the figures add up. */}
        {data.otherBreakdown?.lines.map((l) => (
          <div key={l.category} className="spend-sub">
            <dt>
              {l.label}
              {l.count ? <small> · {Number(l.count).toLocaleString()}</small> : null}
            </dt>
            <dd>{money(l.price, data.unit)}</dd>
          </div>
        ))}
        {data.otherBreakdown?.rest ? (
          <div className="spend-sub">
            <dt>Everything else</dt>
            <dd>{money(data.otherBreakdown.rest, data.unit)}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

export default function TwilioSpendCard() {
  const timeZone = useTimeZone();
  const [spend, setSpend] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (refresh = false) => {
    try {
      setLoading(true);
      setError("");
      setSpend(await apiFetch(`/twilio-settings/spend${refresh ? "?refresh=1" : ""}`));
    } catch (err) {
      setError(err.message || "Failed to load Twilio spend");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Spelled-out zone here especially: this card also shows a UTC-day figure
  // from Twilio, so "Updated 5:40 PM" with no zone is the one line on the
  // dashboard a reader is most likely to misread.
  const fetched = formatTimeWithZone(spend?.fetchedAt, timeZone, "");

  return (
    <div className="card spend-card">
      <div className="card-head">
        <div>
          <div className="card-title">Twilio spend</div>
          <div className="card-sub">Whole Twilio account, from Twilio&apos;s usage records</div>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => load(true)}
          disabled={loading}
          style={{ padding: "6px 12px", fontSize: 12.5, fontWeight: 600 }}
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {error ? <p className="status-error">{error}</p> : null}
      {spend && !spend.ok ? <p className="muted">{spend.message}</p> : null}
      {!spend && loading ? <p className="muted">Loading…</p> : null}

      {spend?.ok ? (
        <>
          <div className="spend-grid">
            <Period title="Today" data={spend.today} />
            <Period title="This month" data={spend.thisMonth} />
          </div>
          <p className="muted spend-note">
            Twilio&apos;s day and month run on UTC (a new day starts at 7 PM Eastern, 8 PM in summer), and its usage can
            lag a few minutes. Includes anything else on the same Twilio account. Updated {fetched}.
          </p>
        </>
      ) : null}
    </div>
  );
}
