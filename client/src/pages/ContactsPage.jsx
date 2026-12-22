import { useEffect, useState } from "react";
import { apiFetch } from "../services/api";
import AppLayout from "../components/AppLayout";
import { useTimeZone } from "../context/TimezoneContext";
import { formatDate, formatDateTime } from "../utils/timezones";

const STATUS_OPTIONS = [
  { label: "All", value: "all" },
  { label: "New", value: "new" },
  { label: "Active", value: "active" },
  { label: "Replied", value: "replied" },
  { label: "Opted Out", value: "opted_out" },
  { label: "Invalid", value: "invalid" },
];

// P8: "imported but never put in a campaign". The server does the anti-join;
// this only picks which set to ask for.
const ENROLLED_OPTIONS = [
  { label: "All contacts", value: "all" },
  { label: "Not in any campaign", value: "no" },
  { label: "In a campaign", value: "yes" },
];

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 250, 500];
const MAX_PAGE_SIZE = 999;
const DEFAULT_PAGE_SIZE = 25;
const PAGE_SIZE_STORAGE_KEY = "fdg-contacts-page-size";

function clampPageSize(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(n, MAX_PAGE_SIZE);
}

function loadSavedPageSize() {
  try {
    const saved = localStorage.getItem(PAGE_SIZE_STORAGE_KEY);
    return saved ? clampPageSize(saved) : DEFAULT_PAGE_SIZE;
  } catch {
    return DEFAULT_PAGE_SIZE;
  }
}

function savePageSize(size) {
  try {
    localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(size));
  } catch {
    // Storage unavailable (private mode etc.) — the size just won't persist.
  }
}

function getInitials(name) {
  const s = String(name || "").trim();
  if (!s) return "?";
  const parts = s.split(/\s+/);
  return (
    ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "?"
  );
}

// Deterministic per-contact avatar color from the name (white initials on it).
function avatarColor(name) {
  const s = String(name || "");
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  return `linear-gradient(135deg, hsl(${hue} 55% 45%), hsl(${(hue + 26) % 360} 60% 34%))`;
}

export default function ContactsPage() {
  // Account timezone everywhere a time is shown.
  const timeZone = useTimeZone();
  const [initialPageSize] = useState(loadSavedPageSize);
  const [contacts, setContacts] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: initialPageSize,
    total: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  });

  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [enrolled, setEnrolled] = useState("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [selectedContact, setSelectedContact] = useState(null);
  // P9: editing the name a contact is greeted by in texts.
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState({ firstName: "", lastName: "", fullName: "" });
  const [savingName, setSavingName] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [removingDnt, setRemovingDnt] = useState(false);

  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messageText, setMessageText] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);

  const [campaigns, setCampaigns] = useState([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState("");
  const [bulkEnrolling, setBulkEnrolling] = useState(false);
  const [selectedContactIds, setSelectedContactIds] = useState([]);

  // Custom page size: shown as a number box when the size isn't a preset.
  const [customPageSize, setCustomPageSize] = useState(
    !PAGE_SIZE_OPTIONS.includes(initialPageSize)
  );
  const [pageSizeDraft, setPageSizeDraft] = useState(String(initialPageSize));

  async function fetchContacts(
    nextPage = 1,
    nextSearch = appliedSearch,
    nextStatus = status,
    nextLimit = pagination.limit,
    nextEnrolled = enrolled
  ) {
    try {
      setLoading(true);
      setError("");
      setSuccess("");

      const params = new URLSearchParams({
        page: String(nextPage),
        limit: String(clampPageSize(nextLimit)),
        search: nextSearch,
        status: nextStatus,
        enrolled: nextEnrolled,
      });

      const data = await apiFetch(`/contacts?${params.toString()}`);
      setContacts(data.items || []);
      setPagination(data.pagination || {});
    } catch (err) {
      setError(err.message || "Failed to load contacts");
    } finally {
      setLoading(false);
    }
  }

  async function fetchCampaigns() {
    try {
      const data = await apiFetch("/campaigns");
      setCampaigns(data.items || []);
    } catch (err) {
      setError(err.message || "Failed to load campaigns");
    }
  }

  // Campaign plan C1 (Q8c): take a number off the do-not-text list by hand.
  async function handleRemoveDoNotText(id) {
    if (!window.confirm("Remove this number from the do-not-text list? Campaigns will be able to text it again.")) {
      return;
    }
    try {
      setRemovingDnt(true);
      setError("");
      await apiFetch(`/contacts/${id}/do-not-text`, { method: "DELETE" });
      setSuccess("Removed from the do-not-text list");
      const data = await apiFetch(`/contacts/${id}`);
      setSelectedContact(data);
    } catch (err) {
      setError(err.message || "Failed to update the do-not-text list");
    } finally {
      setRemovingDnt(false);
    }
  }

  function startEditingName() {
    setNameDraft({
      firstName: selectedContact.firstName || "",
      lastName: selectedContact.lastName || "",
      fullName: selectedContact.fullName || "",
    });
    setEditingName(true);
    setError("");
    setSuccess("");
  }

  async function handleSaveName() {
    try {
      setSavingName(true);
      setError("");
      const data = await apiFetch(`/contacts/${selectedContact._id}/name`, {
        method: "PATCH",
        body: JSON.stringify(nameDraft),
      });
      setSelectedContact(data.contact);
      setEditingName(false);
      // Refresh first: fetchContacts clears the success message, and called
      // with no page it would send the user back to page 1.
      await fetchContacts(pagination.page);
      setSuccess(
        data.changed?.length ? "Name updated" : "No change — the name was already that"
      );
    } catch (err) {
      setError(err.message || "Failed to update the name");
    } finally {
      setSavingName(false);
    }
  }

  async function fetchContactDetails(id) {
    try {
      setLoadingDetails(true);
      setError("");
      setSuccess("");

      const data = await apiFetch(`/contacts/${id}`);
      setSelectedContact(data);
    } catch (err) {
      setError(err.message || "Failed to load contact details");
    } finally {
      setLoadingDetails(false);
    }
  }

  async function fetchMessages(contactId) {
    try {
      setLoadingMessages(true);
      setError("");

      const data = await apiFetch(`/messages/contact/${contactId}`);
      setMessages(data.items || []);
    } catch (err) {
      setError(err.message || "Failed to load messages");
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  }

  async function handleSelectContact(contactId) {
    await fetchContactDetails(contactId);
    await fetchMessages(contactId);
  }

  async function handleSendMessage(e) {
    e.preventDefault();

    if (!selectedContact?._id) {
      setError("Select a contact first");
      return;
    }

    if (!messageText.trim()) {
      setError("Message cannot be empty");
      return;
    }

    try {
      setSendingMessage(true);
      setError("");
      setSuccess("");

      const payload = {
        contactId: selectedContact._id,
        body: messageText.trim(),
      };

      const data = await apiFetch("/messages/send", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      setMessages((prev) => [...prev, data.item]);
      setMessageText("");
      setSuccess("Message sent successfully");
    } catch (err) {
      setError(err.message || "Failed to send message");
    } finally {
      setSendingMessage(false);
    }
  }

  async function handleSingleEnroll(contactId) {
    if (!selectedCampaignId) {
      setError("Select a campaign first");
      return;
    }

    try {
      setBulkEnrolling(true);
      setError("");
      setSuccess("");

      await apiFetch("/enrollments", {
        method: "POST",
        body: JSON.stringify({
          contactId,
          campaignId: selectedCampaignId,
        }),
      });

      setSuccess("Contact enrolled successfully");
    } catch (err) {
      setError(err.message || "Failed to enroll contact");
    } finally {
      setBulkEnrolling(false);
    }
  }

  async function handleBulkEnroll() {
    if (!selectedContactIds.length) {
      setError("Select at least one contact");
      return;
    }

    if (!selectedCampaignId) {
      setError("Select a campaign");
      return;
    }

    try {
      setBulkEnrolling(true);
      setError("");
      setSuccess("");

      const data = await apiFetch("/enrollments/bulk", {
        method: "POST",
        body: JSON.stringify({
          contactIds: selectedContactIds,
          campaignId: selectedCampaignId,
        }),
      });

      setSuccess(
        `Bulk enrollment complete. Created: ${data.createdCount}, Skipped: ${data.skippedCount}`
      );

      setSelectedContactIds([]);
      setSelectedCampaignId("");
    } catch (err) {
      setError(err.message || "Bulk enrollment failed");
    } finally {
      setBulkEnrolling(false);
    }
  }

  function toggleContactSelection(contactId) {
    setSelectedContactIds((prev) =>
      prev.includes(contactId)
        ? prev.filter((id) => id !== contactId)
        : [...prev, contactId]
    );
  }

  function toggleSelectAllOnPage() {
    const pageIds = contacts.map((c) => c._id);
    const allSelected = pageIds.every((id) => selectedContactIds.includes(id));

    if (allSelected) {
      setSelectedContactIds((prev) =>
        prev.filter((id) => !pageIds.includes(id))
      );
    } else {
      setSelectedContactIds((prev) => [...new Set([...prev, ...pageIds])]);
    }
  }

  function handleSearchSubmit(e) {
    e.preventDefault();
    const nextSearch = search.trim();
    setAppliedSearch(nextSearch);
    setSelectedContactIds([]);
    fetchContacts(1, nextSearch, status, pagination.limit);
  }

  function handleStatusChange(e) {
    const nextStatus = e.target.value;
    setStatus(nextStatus);
    setSelectedContactIds([]);
    fetchContacts(1, appliedSearch, nextStatus, pagination.limit);
  }

  function handleEnrolledChange(e) {
    const nextEnrolled = e.target.value;
    setEnrolled(nextEnrolled);
    setSelectedContactIds([]);
    // Passed explicitly: setEnrolled has not landed yet when this fires.
    fetchContacts(1, appliedSearch, status, pagination.limit, nextEnrolled);
  }

  function applyLimit(value) {
    const nextLimit = clampPageSize(value);
    setPageSizeDraft(String(nextLimit));
    savePageSize(nextLimit);

    if (nextLimit === pagination.limit) return;

    setPagination((prev) => ({
      ...prev,
      page: 1,
      limit: nextLimit,
    }));

    setSelectedContactIds([]);
    fetchContacts(1, appliedSearch, status, nextLimit);
  }

  function handleLimitChange(e) {
    if (e.target.value === "custom") {
      setCustomPageSize(true);
      setPageSizeDraft(String(pagination.limit));
      return;
    }

    setCustomPageSize(false);
    applyLimit(e.target.value);
  }

  function handleCustomLimitKeyDown(e) {
    // Enter applies the size instead of submitting the search form.
    if (e.key === "Enter") {
      e.preventDefault();
      applyLimit(pageSizeDraft);
    }
  }

  function handlePrevPage() {
    if (pagination.hasPrevPage) {
      setSelectedContactIds([]);
      fetchContacts(
        pagination.page - 1,
        appliedSearch,
        status,
        pagination.limit
      );
    }
  }

  function handleNextPage() {
    if (pagination.hasNextPage) {
      setSelectedContactIds([]);
      fetchContacts(
        pagination.page + 1,
        appliedSearch,
        status,
        pagination.limit
      );
    }
  }

  useEffect(() => {
    fetchContacts(1, appliedSearch, status, pagination.limit);
    fetchCampaigns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AppLayout>
      <div className="contacts-page">
        <div className="contacts-toolbar">
          <h1>Contacts</h1>

          <form className="contacts-filters" onSubmit={handleSearchSubmit}>
            <input
              type="text"
              placeholder="Search name, email, phone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />

            <select value={status} onChange={handleStatusChange}>
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              value={enrolled}
              onChange={handleEnrolledChange}
              aria-label="Filter by campaign enrollment"
            >
              {ENROLLED_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              value={customPageSize ? "custom" : pagination.limit}
              onChange={handleLimitChange}
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  Show {size}
                </option>
              ))}
              <option value="custom">Custom…</option>
            </select>

            {customPageSize && (
              <input
                type="number"
                className="page-size-input"
                min={1}
                max={MAX_PAGE_SIZE}
                value={pageSizeDraft}
                onChange={(e) => setPageSizeDraft(e.target.value)}
                onKeyDown={handleCustomLimitKeyDown}
                onBlur={() => applyLimit(pageSizeDraft)}
                aria-label={`Rows per page (1–${MAX_PAGE_SIZE})`}
                title={`Rows per page (1–${MAX_PAGE_SIZE}). Press Enter to apply.`}
              />
            )}

            <button type="submit">Search</button>
          </form>
        </div>

        <div className="bulk-enroll-bar">
          <div className="bulk-enroll-count">
            {selectedContactIds.length} selected
          </div>

          <select
            value={selectedCampaignId}
            onChange={(e) => setSelectedCampaignId(e.target.value)}
          >
            <option value="">Select Campaign</option>
            {campaigns.map((campaign) => (
              <option key={campaign._id} value={campaign._id}>
                {campaign.name}
              </option>
            ))}
          </select>

          <button
            className="btn-primary"
            onClick={handleBulkEnroll}
            disabled={
              bulkEnrolling || !selectedContactIds.length || !selectedCampaignId
            }
          >
            {bulkEnrolling ? "Enrolling..." : "Enroll Selected"}
          </button>
        </div>

        {error ? <p className="status-error">{error}</p> : null}
        {success ? <p className="status-success">{success}</p> : null}

        <div className="contacts-layout">
          <div className="contacts-list-card">
            {loading ? (
              <p>Loading contacts...</p>
            ) : (
              <>
                <div className="table-scroll">
                <table className="contacts-table">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          checked={
                            contacts.length > 0 &&
                            contacts.every((c) =>
                              selectedContactIds.includes(c._id)
                            )
                          }
                          onChange={toggleSelectAllOnPage}
                        />
                      </th>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Phone</th>
                      <th>Status</th>
                      <th>Source</th>
                      {enrolled === "no" ? <th>Imported</th> : null}
                    </tr>
                  </thead>

                  <tbody>
                    {contacts.length ? (
                      contacts.map((contact) => (
                        <tr
                          key={contact._id}
                          onClick={() => handleSelectContact(contact._id)}
                          className={`contact-row ${
                            selectedContact?._id === contact._id
                              ? "contact-row-active"
                              : ""
                          }`}
                        >
                          <td onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={selectedContactIds.includes(contact._id)}
                              onChange={() =>
                                toggleContactSelection(contact._id)
                              }
                            />
                          </td>

                          <td>
                            <div className="cell-id">
                              <span
                                className="row-avatar"
                                style={{ background: avatarColor(contact.fullName) }}
                              >
                                {getInitials(contact.fullName)}
                              </span>
                              <span className="t-primary">
                                {contact.fullName || "-"}
                              </span>
                            </div>
                          </td>
                          <td>{contact.email || "-"}</td>
                          <td>{contact.phone || "-"}</td>
                          <td>
                            <span
                              className={`status-badge status-${contact.status}`}
                            >
                              {contact.status}
                            </span>
                          </td>
                          <td>{contact.source || "-"}</td>
                          {enrolled === "no" ? (
                            <td className="contact-import-cell">
                              <span>
                                {contact.createdAt
                                  ? formatDate(contact.createdAt, timeZone)
                                  : "-"}
                              </span>
                              <small title={contact.uploadBatch?.originalFileName || ""}>
                                {contact.uploadBatch?.originalFileName || "No import file"}
                              </small>
                            </td>
                          ) : null}
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={enrolled === "no" ? 7 : 6}>
                          {enrolled === "no"
                            ? "Every contact is in at least one campaign"
                            : "No contacts found"}
                        </td>
                      </tr>
                    )}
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
            )}
          </div>

          <aside className="contact-detail-card">
            {loadingDetails ? (
              <p>Loading details...</p>
            ) : selectedContact ? (
              <>
                <div className="detail-head">
                  <h2>Contact Details</h2>
                  {!editingName ? (
                    <button type="button" className="link-btn" onClick={startEditingName}>
                      Edit name
                    </button>
                  ) : null}
                </div>

                {editingName ? (
                  <div className="name-editor">
                    <label>
                      First name
                      <input
                        type="text"
                        value={nameDraft.firstName}
                        maxLength={200}
                        onChange={(e) =>
                          setNameDraft((d) => ({ ...d, firstName: e.target.value }))
                        }
                      />
                    </label>

                    <label>
                      Last name
                      <input
                        type="text"
                        value={nameDraft.lastName}
                        maxLength={200}
                        onChange={(e) =>
                          setNameDraft((d) => ({ ...d, lastName: e.target.value }))
                        }
                      />
                    </label>

                    <label>
                      Full name
                      <input
                        type="text"
                        value={nameDraft.fullName}
                        maxLength={200}
                        onChange={(e) =>
                          setNameDraft((d) => ({ ...d, fullName: e.target.value }))
                        }
                      />
                    </label>

                    <p className="field-note">
                      Texts greet this contact by their first name. The full name is kept
                      separately, so a name like &quot;Mary Ann Fletcher&quot; stays whole here
                      while texts say &quot;Mary&quot;.
                    </p>

                    <div className="name-editor-actions">
                      <button type="button" onClick={handleSaveName} disabled={savingName}>
                        {savingName ? "Saving..." : "Save name"}
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => setEditingName(false)}
                        disabled={savingName}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="detail-grid">
                  <div>
                    <strong>Full Name</strong>
                    <p>{selectedContact.fullName || "-"}</p>
                  </div>

                  <div>
                    <strong>First Name</strong>
                    <p>
                      {selectedContact.firstName || "-"}
                      <span className="field-note"> — used in texts</span>
                    </p>
                  </div>

                  <div>
                    <strong>Last Name</strong>
                    <p>{selectedContact.lastName || "-"}</p>
                  </div>

                  <div>
                    <strong>Email</strong>
                    <p>{selectedContact.email || "-"}</p>
                  </div>

                  <div>
                    <strong>Domain</strong>
                    <p>{selectedContact.domainName || "-"}</p>
                  </div>

                  <div>
                    <strong>Phone</strong>
                    <p>{selectedContact.phone || "-"}</p>
                  </div>

                  <div>
                    <strong>Status</strong>
                    <p>{selectedContact.status || "-"}</p>
                  </div>
                </div>

                {selectedContact.doNotText ? (
                  <div className="dnt-box" role="note">
                    <strong>On the do-not-text list</strong>
                    <div>
                      Undelivered on{" "}
                      {formatDate(selectedContact.doNotText.since, timeZone)}
                      {selectedContact.doNotText.errorMessage
                        ? ` — ${selectedContact.doNotText.errorMessage}`
                        : selectedContact.doNotText.errorCode
                          ? ` (${selectedContact.doNotText.errorCode})`
                          : ""}
                      . Campaigns won&apos;t text this number.
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveDoNotText(selectedContact._id)}
                      disabled={removingDnt}
                    >
                      {removingDnt ? "Removing…" : "Remove from do-not-text list"}
                    </button>
                  </div>
                ) : null}

                <div className="enroll-panel">
                  <h3>Enroll in Campaign</h3>

                  <select
                    value={selectedCampaignId}
                    onChange={(e) => setSelectedCampaignId(e.target.value)}
                  >
                    <option value="">Select Campaign</option>
                    {campaigns.map((campaign) => (
                      <option key={campaign._id} value={campaign._id}>
                        {campaign.name}
                      </option>
                    ))}
                  </select>

                  <button
                    onClick={() => handleSingleEnroll(selectedContact._id)}
                    disabled={bulkEnrolling}
                  >
                    Enroll Contact
                  </button>
                </div>

                <div className="messages-panel">
                  <div className="messages-panel-header">
                    <h3>Message Thread</h3>
                  </div>

                  <div className="messages-thread">
                    {loadingMessages ? (
                      <p>Loading messages...</p>
                    ) : messages.length ? (
                      messages.map((msg) => (
                        <div
                          key={msg._id}
                          className={`message-bubble ${
                            msg.direction === "outbound"
                              ? "message-bubble-outbound"
                              : "message-bubble-inbound"
                          }`}
                        >
                          <div className="message-body">{msg.body}</div>
                          <div className="message-meta">
                            <span>{msg.status}</span>
                            <span>
                              {formatDateTime(msg.createdAt, timeZone)}
                            </span>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p>No messages yet.</p>
                    )}
                  </div>

                  <form className="message-compose" onSubmit={handleSendMessage}>
                    <textarea
                      rows="3"
                      placeholder="Type your SMS message..."
                      value={messageText}
                      onChange={(e) => setMessageText(e.target.value)}
                    />

                    <button type="submit" disabled={sendingMessage}>
                      {sendingMessage ? "Sending..." : "Send Message"}
                    </button>
                  </form>
                </div>
              </>
            ) : (
              <>
                <h2>Contact Details</h2>
                <p>Select a contact to view details.</p>
              </>
            )}
          </aside>
        </div>
      </div>
    </AppLayout>
  );
}