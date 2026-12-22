import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../services/api";
import AppLayout from "../components/AppLayout";
import { useTimeZone } from "../context/TimezoneContext";
import { formatDateTime, formatDateTimeWithZone } from "../utils/timezones";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 250, 500];

// Mirrors the enum on the Enrollment model. "all" is the absence of a filter,
// not a status, and the API treats it that way.
const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "completed", label: "Completed" },
  { value: "replied", label: "Replied" },
  { value: "stopped", label: "Stopped" },
  { value: "failed", label: "Failed" },
];

// Long enough that a typed name is one request rather than one per keystroke,
// short enough to feel immediate.
const SEARCH_DEBOUNCE_MS = 400;

function getStepSummary(enrollment) {
  const currentStep = enrollment?.currentStep ?? "-";
  const totalSteps = enrollment?.campaignId?.steps?.length ?? "-";
  return `${currentStep} / ${totalSteps}`;
}

export default function EnrollmentsPage() {
  // Account timezone, not the browser's: the server decides the sending
  // window and the daily cap in this zone, so "next send at" shown in any
  // other zone invites the wrong conclusion.
  const timeZone = useTimeZone();
  const [enrollments, setEnrollments] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [stats, setStats] = useState({
    total: 0,
    active: 0,
    completed: 0,
    stopped: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedEnrollment, setSelectedEnrollment] = useState(null);

  // P7: filter and search. `searchInput` is what is being typed; `appliedSearch`
  // is what has actually been sent, so the request is debounced without the box
  // lagging behind the keyboard.
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [searchCap, setSearchCap] = useState(0);

  // Typing sends several requests; they can come back out of order, and the
  // last one to arrive is not always the one for what is now in the box.
  const requestRef = useRef(0);

  async function loadEnrollments(overrides = {}) {
    const nextPage = overrides.page ?? pagination.page ?? 1;
    const nextLimit = Math.min(overrides.limit ?? pagination.limit ?? 25, 500);
    const nextStatus = overrides.status ?? statusFilter;
    const nextSearch = overrides.search ?? appliedSearch;

    const requestId = (requestRef.current += 1);

    try {
      setLoading(true);
      setError("");

      const params = new URLSearchParams({
        page: String(nextPage),
        limit: String(nextLimit),
      });
      if (nextStatus && nextStatus !== "all") params.set("status", nextStatus);
      if (nextSearch) params.set("search", nextSearch);

      const data = await apiFetch(`/enrollments?${params.toString()}`);

      // A newer request has gone out since; its answer is the current one.
      if (requestId !== requestRef.current) return;

      const items = data.items || [];

      setEnrollments(items);
      setPagination(data.pagination || {});
      setStats(data.stats || {});
      setSearchTruncated(Boolean(data.filters?.searchTruncated));
      setSearchCap(Number(data.filters?.searchCap) || 0);
      setSelectedEnrollment((prev) => {
        if (!items.length) return null;
        if (!prev) return items[0];
        return items.find((item) => item._id === prev._id) || items[0];
      });
    } catch (err) {
      if (requestId !== requestRef.current) return;
      setError(err.message || "Failed to load enrollments");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }

  // Hold the keystrokes, then apply.
  useEffect(() => {
    const timer = setTimeout(
      () => setAppliedSearch(searchInput.trim()),
      SEARCH_DEBOUNCE_MS
    );
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Covers the first load too: both values start at their defaults, so this
  // runs once on mount and again whenever a filter changes. Either way the
  // results go back to page 1, since page 4 of the old filter means nothing.
  useEffect(() => {
    loadEnrollments({ page: 1, status: statusFilter, search: appliedSearch });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, appliedSearch]);

  function handleLimitChange(e) {
    const nextLimit = Math.min(Number(e.target.value) || 25, 500);
    setPagination((prev) => ({ ...prev, page: 1, limit: nextLimit }));
    loadEnrollments({ page: 1, limit: nextLimit });
  }

  function handlePrevPage() {
    if (pagination.hasPrevPage) {
      loadEnrollments({ page: pagination.page - 1 });
    }
  }

  function handleNextPage() {
    if (pagination.hasNextPage) {
      loadEnrollments({ page: pagination.page + 1 });
    }
  }

  const hasFilters = statusFilter !== "all" || Boolean(appliedSearch);

  return (
    <AppLayout>
      <div className="enrollments-page">
        <div className="enrollments-header">
          <div>
            <h1>Enrollments</h1>
            <p>Track automation status, current step, and campaign progress.</p>
          </div>

          <div className="enrollments-header-actions">
            {/* Not disabled while loading: a debounced search reloads on every
                pause, and a box that goes dead mid-word is unusable. */}
            <div className="enrollments-search">
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search name, phone or email"
                aria-label="Search enrollments by contact name, phone or email"
              />
              {searchInput ? (
                <button
                  type="button"
                  className="enrollments-search-clear"
                  onClick={() => setSearchInput("")}
                  aria-label="Clear search"
                >
                  &times;
                </button>
              ) : null}
            </div>

            <select
              aria-label="Filter enrollments by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              disabled={loading}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Rows per page"
              value={pagination.limit}
              onChange={handleLimitChange}
              disabled={loading}
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  Show {size}
                </option>
              ))}
            </select>

            <button onClick={() => loadEnrollments()} disabled={loading}>
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </div>

        <div className="enrollment-stats">
          <div className="stat">
            <div className="stat-ico is-neutral">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="18" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>
            </div>
            <div className="stat-body">
              <div className="stat-label">Total</div>
              <div className="stat-value">{stats.total}</div>
            </div>
          </div>
          <div className="stat">
            <div className="stat-ico is-primary">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </div>
            <div className="stat-body">
              <div className="stat-label">Active</div>
              <div className="stat-value">{stats.active}</div>
            </div>
          </div>
          <div className="stat">
            <div className="stat-ico is-info">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            </div>
            <div className="stat-body">
              <div className="stat-label">Completed</div>
              <div className="stat-value">{stats.completed}</div>
            </div>
          </div>
          <div className="stat">
            <div className="stat-ico is-warn">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
            </div>
            <div className="stat-body">
              <div className="stat-label">Stopped</div>
              <div className="stat-value">{stats.stopped}</div>
            </div>
          </div>
        </div>

        {error ? <p className="status-error">{error}</p> : null}

        {searchTruncated ? (
          <p className="status-warn">
            That search matches more than {searchCap.toLocaleString()} contacts,
            so this is only part of the answer. Type more of the name, phone or
            email to narrow it.
          </p>
        ) : null}

        <div className="enrollments-layout">
          <div className="enrollments-list-card">
            {loading ? (
              <p>Loading enrollments...</p>
            ) : enrollments.length ? (
              <>
              <div className="table-scroll">
              <table className="enrollments-table">
                <thead>
                  <tr>
                    <th>Contact</th>
                    <th>Campaign</th>
                    <th>Step</th>
                    <th>Status</th>
                    <th>Next Send</th>
                  </tr>
                </thead>
                <tbody>
                  {enrollments.map((item) => (
                    <tr
                      key={item._id}
                      onClick={() => setSelectedEnrollment(item)}
                      className={
                        selectedEnrollment?._id === item._id
                          ? "enrollment-row enrollment-row-active"
                          : "enrollment-row"
                      }
                    >
                      <td>
                        <div>{item.contactId?.fullName || "-"}</div>
                        <small>
                          {item.contactId?.normalizedPhone ||
                            item.contactId?.phone ||
                            "-"}
                        </small>
                      </td>
                      <td>{item.campaignId?.name || "-"}</td>
                      <td>{getStepSummary(item)}</td>
                      <td>
                        <span className={`status-badge status-${item.status}`}>
                          {item.status || "-"}
                        </span>
                      </td>
                      <td>{formatDateTimeWithZone(item.nextSendAt, timeZone)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>

              <div className="pagination-bar">
                <button
                  onClick={handlePrevPage}
                  disabled={!pagination.hasPrevPage}
                >
                  Previous
                </button>

                <span>
                  Page {pagination.page} of {pagination.totalPages} | Total{" "}
                  {pagination.total}
                </span>

                <button
                  onClick={handleNextPage}
                  disabled={!pagination.hasNextPage}
                >
                  Next
                </button>
              </div>
              </>
            ) : hasFilters ? (
              <p>
                No enrollments match {appliedSearch ? `"${appliedSearch}"` : "this filter"}
                {appliedSearch && statusFilter !== "all"
                  ? ` with status "${statusFilter}"`
                  : ""}
                .
              </p>
            ) : (
              <p>No enrollments found.</p>
            )}
          </div>

          <aside className="enrollment-detail-card">
            {selectedEnrollment ? (
              <>
                <h2>Enrollment Details</h2>

                <div className="detail-grid">
                  <div>
                    <strong>Contact</strong>
                    <p>{selectedEnrollment.contactId?.fullName || "-"}</p>
                  </div>

                  <div>
                    <strong>Phone</strong>
                    <p>
                      {selectedEnrollment.contactId?.normalizedPhone ||
                        selectedEnrollment.contactId?.phone ||
                        "-"}
                    </p>
                  </div>

                  <div>
                    <strong>Campaign</strong>
                    <p>{selectedEnrollment.campaignId?.name || "-"}</p>
                  </div>

                  <div>
                    <strong>Status</strong>
                    <p>{selectedEnrollment.status || "-"}</p>
                  </div>

                  <div>
                    <strong>Current Step</strong>
                    <p>{selectedEnrollment.currentStep ?? "-"}</p>
                  </div>

                  <div>
                    <strong>Total Steps</strong>
                    <p>{selectedEnrollment.campaignId?.steps?.length ?? "-"}</p>
                  </div>

                  <div>
                    <strong>Next Send At</strong>
                    <p>{formatDateTimeWithZone(selectedEnrollment.nextSendAt, timeZone)}</p>
                  </div>

                  <div>
                    <strong>Stop Reason</strong>
                    <p>{selectedEnrollment.stopReason || "-"}</p>
                  </div>

                  <div>
                    <strong>Last Sent At</strong>
                    <p>{formatDateTime(selectedEnrollment.lastSentAt, timeZone)}</p>
                  </div>

                  <div>
                    <strong>Reply Detected At</strong>
                    <p>{formatDateTime(selectedEnrollment.replyDetectedAt, timeZone)}</p>
                  </div>

                  <div>
                    <strong>Completed At</strong>
                    <p>{formatDateTime(selectedEnrollment.completedAt, timeZone)}</p>
                  </div>

                  <div>
                    <strong>Created At</strong>
                    <p>{formatDateTime(selectedEnrollment.createdAt, timeZone)}</p>
                  </div>

                  <div>
                    <strong>Updated At</strong>
                    <p>{formatDateTime(selectedEnrollment.updatedAt, timeZone)}</p>
                  </div>
                </div>

                <div className="campaign-steps-card">
                  <h3>Campaign Steps</h3>

                  {selectedEnrollment.campaignId?.steps?.length ? (
                    <div className="steps-list">
                      {selectedEnrollment.campaignId.steps.map((step) => {
                        const isCurrent =
                          Number(step.stepNumber) ===
                          Number(selectedEnrollment.currentStep);

                        return (
                          <div
                            key={`${selectedEnrollment._id}-step-${step.stepNumber}`}
                            className={
                              isCurrent ? "step-item step-item-current" : "step-item"
                            }
                          >
                            <div className="step-item-top">
                              <strong>Step {step.stepNumber}</strong>
                              <span>{step.delayHours}h delay</span>
                            </div>
                            <p>{step.body}</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p>No campaign steps found.</p>
                  )}
                </div>
              </>
            ) : (
              <>
                <h2>Enrollment Details</h2>
                <p>Select an enrollment to view details.</p>
              </>
            )}
          </aside>
        </div>
      </div>
    </AppLayout>
  );
}