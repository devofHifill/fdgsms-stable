import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trash2, MailOpen, Mail, Tag, Download } from "lucide-react";
import { apiFetch } from "../services/api";
import AppLayout from "../components/AppLayout";
import Linkified from "../components/Linkified";
import MessageMedia from "../components/MessageMedia";
import { useTimeZone } from "../context/TimezoneContext";
import { dayKey, formatTime, formatDate, formatDateTime } from "../utils/timezones";

function isNearBottom(element, threshold = 120) {
  if (!element) return true;

  const distanceFromBottom =
    element.scrollHeight - element.scrollTop - element.clientHeight;

  return distanceFromBottom <= threshold;
}

function sortMessages(items = []) {
  return [...items].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}

function mergeMessages(prev = [], next = []) {
  const map = new Map();

  for (const item of prev) {
    if (item?._id) map.set(item._id, item);
  }

  for (const item of next) {
    if (item?._id) map.set(item._id, item);
  }

  return sortMessages(Array.from(map.values()));
}

function getInitials(name) {
  const s = String(name || "").trim();
  if (!s) return "?";
  const p = s.split(/\s+/);
  return ((p[0]?.[0] || "") + (p[1]?.[0] || "")).toUpperCase() || "?";
}

// Deterministic per-contact avatar color derived from the name, so each contact
// gets a stable, distinct hue (white initials stay readable on it).
function avatarColor(name) {
  const s = String(name || "");
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  return `linear-gradient(135deg, hsl(${hue} 55% 45%), hsl(${(hue + 26) % 360} 60% 34%))`;
}

// Calendar day before the given one, worked out on the key itself so a DST
// change cannot shift it (subtracting 24h sometimes lands on the same day).
function previousDayKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

// "Today" / "Yesterday" are decided in the ACCOUNT zone (P23). Deciding them
// in the browser's put a viewer on the far side of midnight into a different
// day from the one the server recorded.
function dayLabel(value, timeZone) {
  const key = dayKey(value, timeZone);
  if (!key) return "";
  const todayKey = dayKey(new Date(), timeZone);
  if (key === todayKey) return "Today";
  if (key === previousDayKey(todayKey)) return "Yesterday";
  return formatDate(value, timeZone, "");
}

// Conversation-list stamp. The column is narrow, so only today's rows show a
// clock; anything older shows a date, which is the point — the list mixes
// months and a bare "01:18 AM" gives no way to tell them apart.
function listStamp(value, timeZone) {
  const key = dayKey(value, timeZone);
  if (!key) return "";
  const todayKey = dayKey(new Date(), timeZone);
  if (key === todayKey) return formatTime(value, timeZone, "");
  if (key === previousDayKey(todayKey)) return "Yesterday";
  const d = new Date(value);
  if (key.slice(0, 4) === todayKey.slice(0, 4)) {
    return new Intl.DateTimeFormat("en-US", { timeZone, day: "numeric", month: "short" }).format(d);
  }
  return formatDate(value, timeZone, "");
}

// Full date and time, for the title of a stamp that had to be shortened.
function fullStamp(value, timeZone) {
  if (!value) return "";
  return formatDateTime(value, timeZone, "");
}

// Twilio's own words for a message status are not meant for people reading an
// inbox: "accepted" only means Twilio took the message, not that it arrived.
const MESSAGE_STATUS_LABELS = {
  queued: "Queued",
  accepted: "Sent, no delivery report yet",
  sending: "Sending",
  sent: "Sent, no delivery report yet",
  delivered: "Delivered",
  undelivered: "Not delivered",
  failed: "Failed to send",
  received: "Received",
  unknown: "Status unknown",
};

function messageStatusLabel(status) {
  const key = String(status || "").toLowerCase();
  return MESSAGE_STATUS_LABELS[key] || key;
}

const ENROLLMENT_STATUS_LABELS = {
  active: "Active",
  paused: "Paused",
  completed: "Finished",
  stopped: "Stopped",
  replied: "Replied",
  failed: "Failed",
};

// Why an enrollment stopped. Without this the header says "stopped" and leaves
// out the thing that matters — usually that the contact wrote back.
const STOP_REASON_LABELS = {
  replied: "contact replied",
  opted_out: "contact opted out",
  opt_out: "contact opted out",
  unsubscribed: "contact opted out",
  do_not_text_list: "on the do-not-text list",
  manual: "stopped by hand",
  manual_pause: "paused by hand",
  campaign_stopped: "campaign was stopped",
  no_delivery_report: "no delivery report came back",
  missing_phone: "no phone number",
  invalid_phone: "phone number isn't valid",
  non_sms_number: "number can't receive texts",
  send_failed: "sending failed",
  send_not_recorded: "text was sent but couldn't be saved",
};

function stopReasonLabel(reason) {
  const key = String(reason || "").trim();
  if (!key) return "";
  if (STOP_REASON_LABELS[key]) return STOP_REASON_LABELS[key];
  const undelivered = key.match(/^undelivered_step_(\d+)$/);
  if (undelivered) return `step ${undelivered[1]} wasn't delivered`;
  const undeliverable = key.match(/^undeliverable_(.+)$/);
  if (undeliverable) return `carrier rejected it (code ${undeliverable[1]})`;
  return key.replace(/_/g, " ");
}

// A reason only explains something when the run ended early. On a finished
// sequence it is noise ("Finished, sequence finished").
const STATUSES_WORTH_A_REASON = ["stopped", "paused", "failed"];

// "Campaign • Stopped, contact replied • Step 2"
function enrollmentSummary(enrollment) {
  if (!enrollment) return "No active sequence";
  const name = enrollment.campaignId?.name || "Campaign";
  const status =
    ENROLLMENT_STATUS_LABELS[enrollment.status] || enrollment.status || "Unknown";
  const reason = STATUSES_WORTH_A_REASON.includes(enrollment.status)
    ? stopReasonLabel(enrollment.stopReason)
    : "";
  const statusText = reason ? `${status}, ${reason}` : status;
  const step = enrollment.currentStep ? ` • Step ${enrollment.currentStep}` : "";
  return `${name} • ${statusText}${step}`;
}

// Rough SMS segmentation (GSM-7: 160 single / 153 concatenated).
function smsInfo(text) {
  const len = text.length;
  if (len === 0) return { len: 0, seg: 0 };
  const seg = len <= 160 ? 1 : Math.ceil(len / 153);
  return { len, seg };
}

const FAILED_STATUSES = ["failed", "undelivered"];

const FILTERS = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "needs", label: "Needs reply" },
  { key: "replied", label: "Replied" },
];

export default function InboxPage() {
  // Account timezone: day separators and stamps must agree with the server,
  // which decides "today" in this zone.
  const timeZone = useTimeZone();
  const [conversations, setConversations] = useState([]);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [enrollment, setEnrollment] = useState(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  // P11: narrow the list to a day or a range. Sent to the server rather than
  // filtered here, so the total matches and a big inbox is not all shipped.
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showJump, setShowJump] = useState(false);

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [templates, setTemplates] = useState([]);
  const [showTemplates, setShowTemplates] = useState(false);
  const [enrollBusy, setEnrollBusy] = useState(false);

  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // AI reply controls + draft review (Phase 6)
  const [aiMode, setAiMode] = useState("default");
  const [takeover, setTakeover] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [draft, setDraft] = useState(null);
  const [draftText, setDraftText] = useState("");
  const [draftBusy, setDraftBusy] = useState(false);
  // On ≤1280px the context panel becomes a slide-in drawer.
  const [showContext, setShowContext] = useState(false);

  const messagesContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const pollingLockRef = useRef(false);
  const shouldScrollToBottomRef = useRef(false);
  // The contact on screen now. A slow answer for the one before it is dropped
  // rather than shown (or merged) under the wrong name.
  const activeContactRef = useRef(null);
  const draftIdRef = useRef(null);

  const scrollToBottom = useCallback((behavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({
      behavior,
      block: "end",
    });
  }, []);

  async function loadEnrollment(contactId) {
    try {
      const data = await apiFetch(`/enrollments/contact/${contactId}`);
      if (activeContactRef.current !== contactId) return;
      setEnrollment(data || null);
    } catch {
      if (activeContactRef.current === contactId) setEnrollment(null);
    }
  }

  const markRead = useCallback(async (contactId) => {
    if (!contactId) return;
    setConversations((prev) =>
      prev.map((c) =>
        c.contactId === contactId ? { ...c, unreadCount: 0 } : c
      )
    );
    try {
      await apiFetch(`/conversations/${contactId}/read`, { method: "POST" });
    } catch {
      /* ignore — badge will re-sync on next poll */
    }
  }, []);

  const loadTemplates = useCallback(async () => {
    try {
      const data = await apiFetch("/templates");
      setTemplates(data.items || []);
    } catch {
      /* templates are optional */
    }
  }, []);

  // Both panes are on screen together only above the phone breakpoint. Below
  // it the inbox is master/detail, so auto-opening the first conversation
  // would drop you inside a chat and skip the list entirely.
  function hasRoomForBothPanes() {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia("(min-width: 768px)").matches;
  }

  const loadConversations = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (dateFrom) params.set("from", dateFrom);
      if (dateTo) params.set("to", dateTo);
      const qs = params.toString();
      const data = await apiFetch(`/conversations${qs ? `?${qs}` : ""}`);
      const items = Array.isArray(data.items) ? data.items : [];

      setConversations(items);

      setActive((prev) => {
        if (!items.length) return null;
        if (!prev) return hasRoomForBothPanes() ? items[0] : null;

        // Not in the list any more (a new text can move it out of the date
        // filter): stay on it. Jumping to another contact would leave a
        // half-typed reply addressed to the wrong person.
        const matched = items.find((item) => item._id === prev._id);
        return matched || prev;
      });
    } catch (err) {
      setError(err.message || "Failed to load conversations");
    } finally {
      setLoadingConversations(false);
    }
  }, [dateFrom, dateTo]);

  const loadMessages = useCallback(
    async (contactId, options = {}) => {
      if (!contactId) {
        setMessages([]);
        return;
      }

      const { silent = false, forceScroll = false } = options;

      try {
        if (!silent) {
          setLoadingMessages(true);
        }

        const nearBottomBeforeUpdate = isNearBottom(messagesContainerRef.current);

        const data = await apiFetch(`/conversations/${contactId}/messages`);
        if (activeContactRef.current !== contactId) return;
        const items = Array.isArray(data.items) ? data.items : [];

        setMessages((prev) => {
          const merged = silent ? mergeMessages(prev, items) : sortMessages(items);

          const hadMessages = prev.length;
          const hasNewerCount = merged.length > hadMessages;

          if (forceScroll || nearBottomBeforeUpdate || hasNewerCount) {
            shouldScrollToBottomRef.current = true;
          }

          return merged;
        });
      } catch (err) {
        if (!silent) {
          setError(err.message || "Failed to load messages");
        }
      } finally {
        if (!silent) {
          setLoadingMessages(false);
        }
      }
    },
    []
  );

  const handleSelect = useCallback(
    async (conv) => {
      if (!conv?.contactId) return;

      setError("");
      activeContactRef.current = conv.contactId;
      setActive(conv);
      shouldScrollToBottomRef.current = true;

      await Promise.all([
        loadMessages(conv.contactId, { silent: false, forceScroll: true }),
        loadEnrollment(conv.contactId),
      ]);
    },
    [loadMessages]
  );

  const handleSend = useCallback(
    async (e) => {
      e.preventDefault();

      if (!text.trim() || !active || sending) return;

      if (active?.contact?.status === "opted_out") {
        setError("This contact has opted out. Sending is disabled.");
        return;
      }

      try {
        setSending(true);
        setError("");
        setNotice("");

        const res = await apiFetch("/messages/send", {
          method: "POST",
          body: JSON.stringify({
            contactId: active.contactId,
            body: text.trim(),
          }),
        });

        if (res?.item && activeContactRef.current === active.contactId) {
          setMessages((prev) => mergeMessages(prev, [res.item]));
          shouldScrollToBottomRef.current = true;
        }

        // Sent to a number on the do-not-text list (Settings: allow with a warning).
        if (res?.warning) setNotice(`Sent. ${res.warning}`);

        setText("");

        await loadConversations();
      } catch (err) {
        setError(err.message || "Failed to send message");
      } finally {
        setSending(false);
      }
    },
    [active, sending, text, loadConversations]
  );

  const handleDeleteMessage = useCallback(
    async (messageId) => {
      if (!messageId) return;
      if (!window.confirm("Delete this message? This cannot be undone.")) return;

      try {
        setError("");
        await apiFetch(`/conversations/messages/${messageId}`, {
          method: "DELETE",
        });

        setMessages((prev) => prev.filter((m) => m._id !== messageId));
        await loadConversations();
      } catch (err) {
        setError(err.message || "Failed to delete message");
      }
    },
    [loadConversations]
  );

  const handleDeleteConversation = useCallback(async () => {
    if (!active?.contactId) return;

    const name = active.contact?.fullName || "this contact";
    if (
      !window.confirm(
        `Delete the entire conversation with ${name}? This removes all messages and cannot be undone.`
      )
    ) {
      return;
    }

    try {
      setError("");
      await apiFetch(`/conversations/${active.contactId}`, {
        method: "DELETE",
      });

      setActive(null);
      setMessages([]);
      setEnrollment(null);
      await loadConversations();
    } catch (err) {
      setError(err.message || "Failed to delete conversation");
    }
  }, [active, loadConversations]);

  const toggleSelect = useCallback((contactId, e) => {
    e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(contactId)) next.delete(contactId);
      else next.add(contactId);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const handleBulkDelete = useCallback(async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    if (
      !window.confirm(
        `Delete ${ids.length} conversation${ids.length === 1 ? "" : "s"}? This removes all their messages and cannot be undone.`
      )
    ) {
      return;
    }

    try {
      setBulkDeleting(true);
      setError("");
      await apiFetch("/conversations/bulk-delete", {
        method: "POST",
        body: JSON.stringify({ contactIds: ids }),
      });

      if (active?.contactId && ids.includes(active.contactId)) {
        setActive(null);
        setMessages([]);
        setEnrollment(null);
      }

      setSelectedIds(new Set());
      await loadConversations();
    } catch (err) {
      setError(err.message || "Failed to delete conversations");
    } finally {
      setBulkDeleting(false);
    }
  }, [selectedIds, active, loadConversations]);

  const handleBulkMarkRead = useCallback(
    async (read) => {
      const ids = Array.from(selectedIds);
      if (!ids.length) return;

      try {
        setBulkBusy(true);
        setError("");
        await apiFetch("/conversations/bulk-read", {
          method: "POST",
          body: JSON.stringify({ contactIds: ids, read }),
        });

        setConversations((prev) =>
          prev.map((c) =>
            ids.includes(c.contactId)
              ? { ...c, unreadCount: read ? 0 : Math.max(c.unreadCount || 0, 1) }
              : c
          )
        );
      } catch (err) {
        setError(err.message || "Failed to update conversations");
      } finally {
        setBulkBusy(false);
      }
    },
    [selectedIds]
  );

  const handleBulkTag = useCallback(async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;

    const raw = window.prompt("Add tag(s) to the selected contacts, comma-separated:");
    if (!raw || !raw.trim()) return;

    const tags = [...new Set(raw.split(",").map((t) => t.trim()).filter(Boolean))];
    if (!tags.length) return;

    try {
      setBulkBusy(true);
      setError("");
      await apiFetch("/contacts/bulk-tags", {
        method: "PATCH",
        body: JSON.stringify({ contactIds: ids, tags, mode: "add" }),
      });
      await loadConversations();
    } catch (err) {
      setError(err.message || "Failed to tag contacts");
    } finally {
      setBulkBusy(false);
    }
  }, [selectedIds, loadConversations]);

  // The CSV carries each contact's whole transcript, which only the server
  // holds, so it is built there and downloaded from the response.
  const handleExportCsv = useCallback(async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;

    try {
      setExporting(true);
      setError("");
      const data = await apiFetch("/conversations/bulk-export", {
        method: "POST",
        body: JSON.stringify({ contactIds: ids }),
      });

      // BOM so Excel opens the file as UTF-8 rather than guessing.
      const blob = new Blob(["﻿", data.csv || ""], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `conversations-export-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || "Failed to export conversations");
    } finally {
      setExporting(false);
    }
  }, [selectedIds]);

  const handleRetry = useCallback(async (messageId) => {
    try {
      setError("");
      const data = await apiFetch(`/messages/${messageId}/retry`, {
        method: "POST",
      });
      if (data?.item) {
        setMessages((prev) =>
          prev.map((m) => (m._id === messageId ? data.item : m))
        );
      }
      if (data?.warning) setNotice(`Sent. ${data.warning}`);
    } catch (err) {
      setError(err.message || "Retry failed");
    }
  }, []);

  const changeEnrollmentStatus = useCallback(
    async (status) => {
      if (!enrollment?._id) return;
      try {
        setEnrollBusy(true);
        setError("");
        const data = await apiFetch(`/enrollments/${enrollment._id}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status }),
        });
        setEnrollment(data.item || null);
      } catch (err) {
        setError(err.message || "Failed to update automation");
      } finally {
        setEnrollBusy(false);
      }
    },
    [enrollment]
  );

  const loadDrafts = useCallback(async (contactId) => {
    if (!contactId) {
      draftIdRef.current = null;
      setDraft(null);
      setDraftText("");
      return;
    }
    try {
      const data = await apiFetch("/ai/drafts?limit=100");
      const items = Array.isArray(data.items) ? data.items : [];
      const mine =
        items.find(
          (d) => String(d.contactId?._id || d.contactId) === String(contactId)
        ) || null;
      if (activeContactRef.current !== contactId) return;
      setDraft(mine);
      // This runs on every poll: only fill the box for a different draft, or
      // it would wipe the edits being typed into it.
      if ((mine?._id || null) !== draftIdRef.current) {
        draftIdRef.current = mine?._id || null;
        setDraftText(mine?.result?.text || "");
      }
    } catch {
      /* drafts are optional — ignore */
    }
  }, []);

  const changeAiMode = useCallback(
    async (mode) => {
      if (!active?.contactId) return;
      try {
        setAiBusy(true);
        setError("");
        await apiFetch(`/ai/contacts/${active.contactId}/ai-mode`, {
          method: "PATCH",
          body: JSON.stringify({ aiMode: mode }),
        });
        setAiMode(mode);
      } catch (err) {
        setError(err.message || "Failed to update AI mode");
      } finally {
        setAiBusy(false);
      }
    },
    [active]
  );

  const claimTakeover = useCallback(async () => {
    if (!active?.contactId) return;
    try {
      setAiBusy(true);
      setError("");
      await apiFetch(`/ai/conversations/${active.contactId}/takeover`, {
        method: "POST",
      });
      setTakeover(true);
    } catch (err) {
      setError(err.message || "Failed to take over");
    } finally {
      setAiBusy(false);
    }
  }, [active]);

  const releaseTakeover = useCallback(
    async (keepAiOff) => {
      if (!active?.contactId) return;
      try {
        setAiBusy(true);
        setError("");
        await apiFetch(`/ai/conversations/${active.contactId}/release`, {
          method: "POST",
          body: JSON.stringify({ keepAiOff: Boolean(keepAiOff) }),
        });
        setTakeover(false);
        if (keepAiOff) setAiMode("forced_off");
      } catch (err) {
        setError(err.message || "Failed to release");
      } finally {
        setAiBusy(false);
      }
    },
    [active]
  );

  const approveDraft = useCallback(async () => {
    if (!draft?._id) return;
    try {
      setDraftBusy(true);
      setError("");
      await apiFetch(`/ai/drafts/${draft._id}/approve`, {
        method: "POST",
        body: JSON.stringify({ text: draftText.trim() }),
      });
      setDraft(null);
      setDraftText("");
      if (active?.contactId) {
        await loadMessages(active.contactId, { silent: true, forceScroll: true });
      }
    } catch (err) {
      setError(err.message || "Failed to send draft");
    } finally {
      setDraftBusy(false);
    }
  }, [draft, draftText, active, loadMessages]);

  const rejectDraft = useCallback(async () => {
    if (!draft?._id) return;
    try {
      setDraftBusy(true);
      setError("");
      await apiFetch(`/ai/drafts/${draft._id}/reject`, { method: "POST" });
      setDraft(null);
      setDraftText("");
    } catch (err) {
      setError(err.message || "Failed to reject draft");
    } finally {
      setDraftBusy(false);
    }
  }, [draft]);

  const applyTemplate = useCallback(
    (body) => {
      const first = (active?.contact?.fullName || "").split(/\s+/)[0] || "there";
      setText(String(body).replace(/\{\{\s*firstName\s*\}\}/g, first));
      setShowTemplates(false);
    },
    [active]
  );

  const saveTemplate = useCallback(async () => {
    const body = text.trim();
    if (!body) return;
    const name = window.prompt("Template name?");
    if (!name || !name.trim()) return;
    try {
      await apiFetch("/templates", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), body }),
      });
      await loadTemplates();
    } catch (err) {
      setError(err.message || "Failed to save template");
    }
  }, [text, loadTemplates]);

  const removeTemplate = useCallback(
    async (id) => {
      try {
        await apiFetch(`/templates/${id}`, { method: "DELETE" });
        await loadTemplates();
      } catch {
        /* ignore */
      }
    },
    [loadTemplates]
  );

  const handleComposerKeyDown = useCallback(
    (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend(e);
      }
    },
    [handleSend]
  );

  const handleMessagesScroll = useCallback((e) => {
    setShowJump(!isNearBottom(e.currentTarget));
  }, []);

  useEffect(() => {
    loadConversations();
    loadTemplates();
  }, [loadConversations, loadTemplates]);

  useEffect(() => {
    activeContactRef.current = active?.contactId || null;
    if (!active?.contactId) {
      setMessages([]);
      setEnrollment(null);
      return;
    }

    loadMessages(active.contactId, {
      silent: false,
      forceScroll: true,
    });
    loadEnrollment(active.contactId);
    loadDrafts(active.contactId);
    setAiMode(active.contact?.aiMode || "default");
    setTakeover(Boolean(active.humanTakeover?.active));
    markRead(active.contactId);
  }, [active?.contactId, loadMessages, markRead, loadDrafts]);

  useEffect(() => {
    const interval = setInterval(async () => {
      if (pollingLockRef.current) return;
      pollingLockRef.current = true;

      try {
        await loadConversations();

        if (active?.contactId) {
          await loadMessages(active.contactId, { silent: true });
          await loadEnrollment(active.contactId);
          await loadDrafts(active.contactId);
        }
      } catch (err) {
        console.error("Inbox polling error:", err);
      } finally {
        pollingLockRef.current = false;
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [active?.contactId, loadConversations, loadMessages, loadDrafts]);

  useEffect(() => {
    if (!shouldScrollToBottomRef.current) return;

    const behavior = messages.length <= 1 ? "auto" : "smooth";
    scrollToBottom(behavior);
    shouldScrollToBottomRef.current = false;
    setShowJump(false);
  }, [messages, scrollToBottom]);

  // Derived: search + filter applied to the conversation list (view only).
  const visibleConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((c) => {
      if (filter === "unread" && !(c.unreadCount > 0)) return false;
      if (filter === "needs" && c.lastDirection !== "inbound") return false;
      if (filter === "replied" && c.lastDirection !== "outbound") return false;

      if (!q) return true;
      const haystack = [
        c.contact?.fullName,
        c.contact?.phone,
        c.normalizedPhone,
        c.lastMessage,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [conversations, search, filter]);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      if (prev.size === visibleConversations.length) return new Set();
      return new Set(visibleConversations.map((c) => c.contactId));
    });
  }, [visibleConversations]);

  // Decorate messages with day separators.
  const messageItems = useMemo(() => {
    const out = [];
    let lastDay = null;
    for (const m of messages) {
      const label = dayLabel(m.createdAt, timeZone);
      if (label && label !== lastDay) {
        out.push({ type: "sep", key: `sep-${label}-${m._id}`, label });
        lastDay = label;
      }
      out.push({ type: "msg", key: m._id, message: m });
    }
    return out;
    // timeZone matters: it arrives from /settings after the first render, and
    // the separators ("Today", "Yesterday", a date) are computed in it.
  }, [messages, timeZone]);

  const composer = smsInfo(text);
  const optedOut = active?.contact?.status === "opted_out";

  return (
    <AppLayout>
      <div
        className={`inbox ${showContext ? "show-context" : ""} ${
          active ? "show-chat" : ""
        }`}
      >
        <aside className="inbox-sidebar">
          <div className="inbox-sidebar-header">
            <h1>Inbox</h1>

            <div className="inbox-search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
              <input
                type="text"
                placeholder="Search name, phone, message"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="inbox-filters">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className={`inbox-filter ${filter === f.key ? "active" : ""}`}
                  onClick={() => setFilter(f.key)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="inbox-dates">
              <label>
                <span>From</span>
                <input
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label="Show conversations from this date"
                />
              </label>

              <label>
                <span>To</span>
                <input
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label="Show conversations up to this date"
                />
              </label>

              {dateFrom || dateTo ? (
                <button
                  type="button"
                  className="inbox-dates-clear"
                  onClick={() => {
                    setDateFrom("");
                    setDateTo("");
                  }}
                >
                  Clear dates
                </button>
              ) : null}
            </div>

            {selectedIds.size > 0 ? (
              <div className="inbox-bulk-bar">
                <label className="inbox-bulk-selectall">
                  <input
                    type="checkbox"
                    checked={
                      visibleConversations.length > 0 &&
                      selectedIds.size === visibleConversations.length
                    }
                    onChange={toggleSelectAll}
                  />
                  {selectedIds.size} selected
                </label>
                <div className="inbox-bulk-actions">
                  <button type="button" onClick={clearSelection} disabled={bulkDeleting || bulkBusy || exporting}>
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkMarkRead(true)}
                    disabled={bulkDeleting || bulkBusy || exporting}
                    title="Mark selected as read"
                  >
                    <MailOpen size={14} />
                    Read
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkMarkRead(false)}
                    disabled={bulkDeleting || bulkBusy || exporting}
                    title="Mark selected as unread"
                  >
                    <Mail size={14} />
                    Unread
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkTag}
                    disabled={bulkDeleting || bulkBusy || exporting}
                    title="Tag selected contacts"
                  >
                    <Tag size={14} />
                    Tag
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    disabled={bulkDeleting || bulkBusy || exporting}
                    title="Export selected as CSV, with full conversations"
                  >
                    <Download size={14} />
                    {exporting ? "Exporting..." : "Export"}
                  </button>
                  <button
                    type="button"
                    className="inbox-bulk-delete"
                    onClick={handleBulkDelete}
                    disabled={bulkDeleting || bulkBusy || exporting}
                  >
                    <Trash2 size={14} />
                    {bulkDeleting ? "Deleting..." : "Delete"}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {loadingConversations ? (
            <div className="empty-sidebar">Loading conversations...</div>
          ) : visibleConversations.length ? (
            visibleConversations.map((c) => {
              const unread = c.unreadCount || 0;
              return (
                <button
                  key={c._id}
                  type="button"
                  className={`conversation ${active?._id === c._id ? "active" : ""} ${unread > 0 ? "is-unread" : ""} ${selectedIds.has(c.contactId) ? "is-selected" : ""}`}
                  onClick={() => handleSelect(c)}
                  aria-label={`Open conversation with ${
                    c.contact?.fullName || "unknown contact"
                  }${unread > 0 ? `, ${unread} unread` : ""}`}
                >
                  <span
                    className="conv-checkbox"
                    onClick={(e) => toggleSelect(c.contactId, e)}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIds.has(c.contactId)}
                      onChange={(e) => toggleSelect(c.contactId, e)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Select ${c.contact?.fullName || "conversation"}`}
                    />
                  </span>
                  <span
                    className="conv-avatar"
                    style={{ background: avatarColor(c.contact?.fullName) }}
                  >
                    {getInitials(c.contact?.fullName)}
                  </span>
                  <span className="conv-main">
                    <span className="conversation-top">
                      <span className="conv-name">
                        {c.contact?.fullName || "Unknown"}
                      </span>
                      <span className="conv-time" title={fullStamp(c.lastMessageAt, timeZone)}>
                        {unread > 0 ? (
                          <span className="conv-unread">{unread}</span>
                        ) : null}
                        {listStamp(c.lastMessageAt, timeZone)}
                      </span>
                    </span>
                    <span className="conv-preview">
                      {c.lastMessage || "No messages yet"}
                    </span>
                    {c.contact?.tags?.length ? (
                      <span className="conv-tags">
                        {c.contact.tags.map((t) => (
                          <span key={t} className="conv-tag">
                            {t}
                          </span>
                        ))}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="empty-sidebar">
              {conversations.length ? "No conversations match." : "No conversations yet"}
            </div>
          )}
        </aside>

        <main className="inbox-chat">
          {active ? (
            <>
              <div className="chat-header">
                <div className="chat-id-group">
                  {/* Phones show one pane at a time, so the chat needs a way
                      back to the list. Hidden at wider widths, where both
                      panes are on screen together. */}
                  <button
                    type="button"
                    className="chat-back"
                    onClick={() => setActive(null)}
                    aria-label="Back to conversations"
                    title="Back to conversations"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
                  </button>
                  <span
                    className="conv-avatar"
                    style={{ background: avatarColor(active.contact?.fullName) }}
                  >
                    {getInitials(active.contact?.fullName)}
                  </span>
                  <div className="chat-header-main">
                    <div className="chat-title">{active.contact?.fullName}</div>
                    <div className="chat-subtitle">
                      {enrollmentSummary(enrollment)}
                    </div>
                  </div>
                </div>

                <div className="chat-header-actions">
                  <button
                    type="button"
                    className="ctx-toggle"
                    onClick={() => setShowContext((v) => !v)}
                    title="Contact & AI details"
                    aria-label="Toggle contact & AI details"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/></svg>
                  </button>
                  <button
                    type="button"
                    className="chat-delete-btn"
                    onClick={handleDeleteConversation}
                    title="Delete this conversation"
                    aria-label="Delete this conversation"
                  >
                    <Trash2 size={16} />
                    <span className="chat-delete-label">Delete chat</span>
                  </button>
                </div>
              </div>

              {error ? <div className="inbox-error-banner">{error}</div> : null}
              {notice ? (
                <div className="inbox-warn-banner" role="status">
                  {notice}
                  <button type="button" onClick={() => setNotice("")} aria-label="Dismiss">×</button>
                </div>
              ) : null}
              {optedOut ? (
                <div className="optout-banner">
                  This contact has opted out — sending is disabled.
                </div>
              ) : null}

              <div
                className="chat-messages"
                ref={messagesContainerRef}
                onScroll={handleMessagesScroll}
              >
                {loadingMessages && !messages.length ? (
                  <div className="empty-chat">Loading messages...</div>
                ) : messages.length ? (
                  messageItems.map((item) =>
                    item.type === "sep" ? (
                      <div key={item.key} className="day-sep">
                        {item.label}
                      </div>
                    ) : (
                      <div
                        key={item.key}
                        className={`bubble ${item.message.direction === "outbound" ? "outbound" : "inbound"}`}
                      >
                        <button
                          type="button"
                          className="bubble-delete-btn"
                          onClick={() => handleDeleteMessage(item.message._id)}
                          title="Delete this message"
                          aria-label="Delete this message"
                        >
                          <Trash2 size={14} />
                        </button>

                        {item.message.body ? (
                          <div className="bubble-body">
                            <Linkified text={item.message.body} />
                          </div>
                        ) : null}

                        <MessageMedia
                          messageId={item.message._id}
                          media={item.message.media}
                        />

                        <div className="bubble-meta">
                          <span>{item.message.messageType || item.message.direction}</span>
                          {item.message.stepNumber ? (
                            <span>Step {item.message.stepNumber}</span>
                          ) : null}
                          <span title={fullStamp(item.message.createdAt, timeZone)}>
                            {formatTime(item.message.createdAt, timeZone, "")}
                          </span>
                          {item.message.direction === "outbound" && item.message.status ? (
                            <span
                              className={`msg-status ${FAILED_STATUSES.includes(item.message.status) ? "bad" : ""}`}
                              title={`Twilio status: ${item.message.status}`}
                            >
                              {messageStatusLabel(item.message.status)}
                            </span>
                          ) : null}
                          {item.message.direction === "outbound" &&
                          FAILED_STATUSES.includes(item.message.status) &&
                          !item.message.metadata?.deliveryError?.permanent ? (
                            <button
                              type="button"
                              className="bubble-retry"
                              onClick={() => handleRetry(item.message._id)}
                            >
                              Retry
                            </button>
                          ) : null}
                        </div>
                        {item.message.direction === "outbound" &&
                        FAILED_STATUSES.includes(item.message.status) &&
                        (item.message.errorMessage || item.message.errorCode) ? (
                          <div className="bubble-error" role="note">
                            {item.message.errorMessage || `Twilio error ${item.message.errorCode}`}
                            {item.message.metadata?.deliveryError?.permanent
                              ? " · This number can't take texts, so retrying won't help."
                              : ""}
                          </div>
                        ) : null}
                      </div>
                    )
                  )
                ) : (
                  <div className="empty-chat">No messages yet</div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {showJump && messages.length ? (
                <button
                  type="button"
                  className="jump-latest"
                  onClick={() => scrollToBottom("smooth")}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                  Jump to latest
                </button>
              ) : null}

              {showTemplates ? (
                <div className="tmpl-popover">
                  <div className="tmpl-head">
                    <span className="ct">Templates</span>
                    <button type="button" className="tmpl-save" onClick={saveTemplate}>
                      + Save current
                    </button>
                  </div>
                  {templates.length ? (
                    templates.map((t) => (
                      <div key={t._id} className="tmpl-item">
                        <div
                          className="tm-main"
                          onClick={() => applyTemplate(t.body)}
                        >
                          <div className="tm-name">{t.name}</div>
                          <div className="tm-body">{t.body}</div>
                        </div>
                        <button
                          type="button"
                          className="tmpl-del"
                          title="Delete template"
                          onClick={() => removeTemplate(t._id)}
                        >
                          ×
                        </button>
                      </div>
                    ))
                  ) : (
                    <div className="tmpl-empty">
                      No templates yet. Type a message and "Save current".
                    </div>
                  )}
                </div>
              ) : null}

              {draft ? (
                <div className="ai-draft-bar">
                  <div className="ai-draft-head">
                    <span>
                      🤖 AI {draft.decision === "escalated" ? "escalation" : "draft"} — review before sending
                    </span>
                    {typeof draft.result?.confidence === "number" ? (
                      <span className="ai-draft-conf">
                        confidence {Math.round(draft.result.confidence * 100)}%
                      </span>
                    ) : null}
                  </div>
                  <textarea
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    rows={2}
                  />
                  <div className="ai-draft-actions">
                    <button
                      type="button"
                      onClick={approveDraft}
                      disabled={draftBusy || optedOut || !draftText.trim()}
                    >
                      {draftBusy ? "Sending..." : "Approve & send"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={rejectDraft}
                      disabled={draftBusy}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ) : null}

              <form className="chat-input" onSubmit={handleSend}>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={optedOut ? "Sending disabled — contact opted out" : "Type a message..."}
                  rows={2}
                  disabled={!active || sending || optedOut}
                />
                <button
                  type="submit"
                  disabled={!active || sending || optedOut || !text.trim()}
                >
                  {sending ? "Sending..." : "Send"}
                </button>
                <div className="composer-tools">
                  <button
                    type="button"
                    className="tmpl-btn"
                    onClick={() => setShowTemplates((v) => !v)}
                  >
                    Templates
                  </button>
                  <div className="composer-meta">
                    {composer.len} chars ·{" "}
                    <span className={composer.seg > 1 ? "warn" : ""}>
                      {composer.seg} segment{composer.seg === 1 ? "" : "s"}
                    </span>
                  </div>
                </div>
              </form>
            </>
          ) : (
            <div className="empty-chat empty-chat-centered">
              Select a conversation
            </div>
          )}
        </main>

        <aside className="inbox-context">
          {active ? (
            <>
              <div className="ctx-head">
                <span
                  className="conv-avatar"
                  style={{ background: avatarColor(active.contact?.fullName) }}
                >
                  {getInitials(active.contact?.fullName)}
                </span>
                <div>
                  <div className="ctx-title">
                    {active.contact?.fullName || "Unknown"}
                  </div>
                  {optedOut ? <div className="ctx-sub">Opted out</div> : null}
                </div>
              </div>

              <div>
                <div className="ctx-section-label">Contact</div>
                <div className="ctx-field">
                  <span className="k">Phone</span>
                  <span className="v">
                    {active.contact?.normalizedPhone || active.contact?.phone || "-"}
                  </span>
                </div>
                <div className="ctx-field">
                  <span className="k">Email</span>
                  <span className="v">{active.contact?.email || "-"}</span>
                </div>
                <div className="ctx-field">
                  <span className="k">Status</span>
                  <span className="v">{active.contact?.status || "-"}</span>
                </div>
                <div className="ctx-field">
                  <span className="k">Line type</span>
                  <span className="v">{active.contact?.lineType || "unknown"}</span>
                </div>
              </div>

              <div>
                <div className="ctx-section-label">Automation</div>
                {enrollment ? (
                  <>
                    <div className="ctx-field">
                      <span className="k">Campaign</span>
                      <span className="v">{enrollment.campaignId?.name || "-"}</span>
                    </div>
                    <div className="ctx-field">
                      <span className="k">Status</span>
                      <span className="v">{enrollment.status || "-"}</span>
                    </div>
                    <div className="ctx-field">
                      <span className="k">Current step</span>
                      <span className="v">{enrollment.currentStep ?? "-"}</span>
                    </div>

                    <div className="ctx-actions">
                      {enrollment.status === "active" ? (
                        <button
                          type="button"
                          onClick={() => changeEnrollmentStatus("paused")}
                          disabled={enrollBusy}
                        >
                          Pause
                        </button>
                      ) : enrollment.status === "completed" ? null : (
                        <button
                          type="button"
                          onClick={() => changeEnrollmentStatus("active")}
                          disabled={enrollBusy}
                        >
                          Resume
                        </button>
                      )}
                      {enrollment.status !== "stopped" ? (
                        <button
                          type="button"
                          className="danger"
                          onClick={() => changeEnrollmentStatus("stopped")}
                          disabled={enrollBusy}
                        >
                          Stop
                        </button>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <div className="ctx-empty">No active sequence</div>
                )}
              </div>

              <div>
                <div className="ctx-section-label">AI Assistant</div>
                <div className="ctx-field">
                  <span className="k">AI mode</span>
                  <select
                    value={aiMode}
                    onChange={(e) => changeAiMode(e.target.value)}
                    disabled={aiBusy}
                  >
                    <option value="default">Default</option>
                    <option value="forced_on">Always on</option>
                    <option value="forced_off">Off</option>
                  </select>
                </div>
                <div className="ctx-field">
                  <span className="k">Human takeover</span>
                  <span className="v">{takeover ? "Active — AI paused" : "Off"}</span>
                </div>
                <div className="ctx-actions">
                  {takeover ? (
                    <>
                      <button
                        type="button"
                        onClick={() => releaseTakeover(false)}
                        disabled={aiBusy}
                      >
                        Release to AI
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => releaseTakeover(true)}
                        disabled={aiBusy}
                      >
                        Keep AI off
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={claimTakeover}
                      disabled={aiBusy}
                    >
                      Take over
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="ctx-empty">Select a conversation to see contact details.</div>
          )}
        </aside>

        <div
          className="ctx-scrim"
          onClick={() => setShowContext(false)}
          aria-hidden="true"
        />
      </div>
    </AppLayout>
  );
}
