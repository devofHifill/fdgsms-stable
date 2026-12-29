// enrollmentController.js → campaign enrollment

// Work: Enrolls contacts into campaigns.

// Usually does:
// enroll one contact into a campaign
// bulk enroll many contacts
// fetch enrollments
// show enrollment status
// track current step / next send time
// In FDGSMS:

// This connects contacts to automation campaigns.

import mongoose from "mongoose";
import Campaign from "../models/Campaign.js";
import Contact from "../models/Contact.js";
import Enrollment from "../models/Enrollment.js";
import { createSystemLog } from "../services/systemLogService.js";
import { prepareForNewContacts } from "../services/campaignScheduleService.js";
import {
  findDoNotText,
  findDoNotTextMany,
  describeListing,
} from "../services/doNotTextService.js";
import {
  buildEnrollmentQuery,
  contactSearchFilter,
  CONTACT_MATCH_CAP,
} from "../services/enrollmentListQuery.js";

function getSortedSteps(campaign) {
  return [...(campaign?.steps || [])].sort(
    (a, b) => Number(a.stepNumber) - Number(b.stepNumber)
  );
}

function getFirstStep(campaign) {
  return getSortedSteps(campaign)[0] || null;
}

function computeNextSendAtFromStep(step, baseDate = new Date()) {
  const delayHours = Number(step?.delayHours || 0);
  return new Date(baseDate.getTime() + delayHours * 60 * 60 * 1000);
}

export async function enrollContact(req, res) {
  try {
    const { contactId, campaignId } = req.body;

    if (!contactId) {
      return res.status(400).json({ message: "contactId is required" });
    }

    if (!campaignId) {
      return res.status(400).json({ message: "campaignId is required" });
    }

    const [contact, campaign] = await Promise.all([
      Contact.findOne({ _id: contactId, isDeleted: false }).lean(),
      Campaign.findById(campaignId).lean(),
    ]);

    if (!contact) {
      return res.status(404).json({ message: "Contact not found" });
    }

    if (contact.optedOut) {
      return res.status(400).json({
        message: "Contact has opted out and cannot be enrolled",
      });
    }

    const listed = await findDoNotText(contact.normalizedPhone);
    if (listed) {
      return res.status(400).json({
        message: `${describeListing(listed)} Campaigns can't text it.`,
      });
    }

    if (!campaign) {
      return res.status(404).json({ message: "Campaign not found" });
    }

    // Campaign plan C4: finished campaigns take no new contacts (one that only
    // ran out of contacts re-opens if its dates still allow).
    const open = await prepareForNewContacts(campaign);
    if (!open.ok) {
      return res.status(400).json({ message: open.message });
    }

    if (!campaign.isActive) {
      // A campaign can be off because it was paused or because it has never
      // been started; "paused" alone misleads for a brand-new one.
      return res.status(400).json({
        message: campaign.lastCampaignSendAt
          ? "Campaign is paused — resume it to enroll contacts"
          : "Campaign isn't active yet — start it to enroll contacts",
      });
    }

    const firstStep = getFirstStep(campaign);

    if (!firstStep) {
      return res.status(400).json({
        message: "Campaign must have at least one step",
      });
    }

    const existing = await Enrollment.findOne({
      contactId,
      campaignId,
      status: "active",
    }).lean();

    if (existing) {
      return res.status(400).json({
        message: "Contact is already actively enrolled in this campaign",
      });
    }

    const now = new Date();

    const enrollment = await Enrollment.create({
      contactId,
      campaignId,
      currentStep: Number(firstStep.stepNumber),
      nextSendAt: computeNextSendAtFromStep(firstStep, now),
      status: "active",
      stopReason: "",
      failureCount: 0,
      lastError: "",
      lastSentAt: null,
      completedAt: null,
      replyDetectedAt: null,
    });

    await createSystemLog({
      level: "info",
      category: "automation",
      event: "contact_enrolled",
      message: "Contact enrolled successfully",
      contactId: contact._id,
      enrollmentId: enrollment._id,
      campaignId: campaign._id,
      metadata: {
        firstStep: Number(firstStep.stepNumber),
        firstDelayHours: Number(firstStep.delayHours || 0),
        nextSendAt: enrollment.nextSendAt,
      },
    });

    return res.status(201).json({
      message: "Contact enrolled successfully",
      item: enrollment,
    });
  } catch (error) {
    await createSystemLog({
      level: "error",
      category: "automation",
      event: "contact_enrollment_failed",
      message: error.message || "Enrollment failed",
      metadata: {
        contactId: req.body?.contactId || "",
        campaignId: req.body?.campaignId || "",
      },
    });

    return res.status(500).json({
      message: "Enrollment failed",
    });
  }
}

export async function bulkEnrollContacts(req, res) {
  try {
    const { contactIds, campaignId } = req.body;

    if (!Array.isArray(contactIds) || contactIds.length === 0) {
      return res.status(400).json({ message: "contactIds is required" });
    }

    if (!campaignId) {
      return res.status(400).json({ message: "campaignId is required" });
    }

    const uniqueContactIds = [...new Set(contactIds.map(String))];

    const campaign = await Campaign.findById(campaignId).lean();

    if (!campaign) {
      return res.status(404).json({ message: "Campaign not found" });
    }

    // Campaign plan C4: finished campaigns take no new contacts (one that only
    // ran out of contacts re-opens if its dates still allow).
    const open = await prepareForNewContacts(campaign);
    if (!open.ok) {
      return res.status(400).json({ message: open.message });
    }

    if (!campaign.isActive) {
      // A campaign can be off because it was paused or because it has never
      // been started; "paused" alone misleads for a brand-new one.
      return res.status(400).json({
        message: campaign.lastCampaignSendAt
          ? "Campaign is paused — resume it to enroll contacts"
          : "Campaign isn't active yet — start it to enroll contacts",
      });
    }

    const firstStep = getFirstStep(campaign);

    if (!firstStep) {
      return res.status(400).json({
        message: "Campaign must have at least one step",
      });
    }

    const contacts = await Contact.find({
      _id: { $in: uniqueContactIds },
      isDeleted: false,
    })
      .select("_id optedOut normalizedPhone")
      .lean();

    // Numbers on the do-not-text list are never enrolled (campaign plan C1).
    const listed = await findDoNotTextMany(contacts.map((item) => item.normalizedPhone));

    // Opted-out and do-not-text contacts are ineligible and excluded here, so
    // the existing skip accounting reports them under skippedContactIds.
    const validContactIds = new Set(
      contacts
        .filter((item) => !item.optedOut && !listed.has(item.normalizedPhone))
        .map((item) => String(item._id))
    );
    const skippedDoNotText = contacts.filter((item) => listed.has(item.normalizedPhone)).length;

    const existing = await Enrollment.find({
      contactId: { $in: uniqueContactIds },
      campaignId,
      status: "active",
    })
      .select("contactId")
      .lean();

    const existingContactIds = new Set(
      existing.map((item) => String(item.contactId))
    );

    const now = new Date();

    const docs = uniqueContactIds
      .filter((contactId) => validContactIds.has(String(contactId)))
      .filter((contactId) => !existingContactIds.has(String(contactId)))
      .map((contactId) => ({
        contactId,
        campaignId,
        currentStep: Number(firstStep.stepNumber),
        nextSendAt: computeNextSendAtFromStep(firstStep, now),
        status: "active",
        stopReason: "",
        failureCount: 0,
        lastError: "",
        lastSentAt: null,
        completedAt: null,
        replyDetectedAt: null,
      }));

    let created = [];
    if (docs.length > 0) {
      created = await Enrollment.insertMany(docs);
    }

    await createSystemLog({
      level: "info",
      category: "automation",
      event: "bulk_enrollment_completed",
      message: "Bulk enrollment completed",
      campaignId,
      metadata: {
        requestedCount: uniqueContactIds.length,
        validContactCount: validContactIds.size,
        createdCount: created.length,
        skippedCount:
          uniqueContactIds.length - created.length,
        skippedDoNotText,
        firstStep: Number(firstStep.stepNumber),
        firstDelayHours: Number(firstStep.delayHours || 0),
      },
    });

    return res.status(200).json({
      message: "Bulk enrollment completed",
      requestedCount: uniqueContactIds.length,
      createdCount: created.length,
      skippedCount: uniqueContactIds.length - created.length,
      skippedDoNotText,
      skippedContactIds: uniqueContactIds.filter(
        (id) =>
          existingContactIds.has(String(id)) ||
          !validContactIds.has(String(id))
      ),
      items: created,
    });
  } catch (error) {
    await createSystemLog({
      level: "error",
      category: "automation",
      event: "bulk_enrollment_failed",
      message: error.message || "Bulk enrollment failed",
      metadata: {
        campaignId: req.body?.campaignId || "",
      },
    });

    return res.status(500).json({
      message: "Bulk enrollment failed",
    });
  }
}

export async function getEnrollments(req, res) {
  try {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 500);
    const skip = (page - 1) * limit;

    const status = String(req.query.status || "").trim();
    const search = String(req.query.search || "").trim();

    // P7: search matches the joined contact, so the contact ids come first and
    // the enrollment query filters on them. Capped, because an unbounded $in
    // over tens of thousands of ids is a query megabytes wide; `truncated`
    // tells the page it is looking at a partial answer.
    const contactFilter = contactSearchFilter(search);
    let contactIds = [];
    let searchTruncated = false;

    if (contactFilter) {
      const matches = await Contact.find(contactFilter)
        .select("_id")
        .limit(CONTACT_MATCH_CAP + 1)
        .lean();

      searchTruncated = matches.length > CONTACT_MATCH_CAP;
      contactIds = matches
        .slice(0, CONTACT_MATCH_CAP)
        .map((contact) => contact._id);
    }

    const query = buildEnrollmentQuery({ status, search, contactIds });

    // Status counts are computed across ALL enrollments (ignoring the current
    // filter/page) so the summary stat cards stay accurate regardless of paging.
    const [items, total, statusCounts] = await Promise.all([
      Enrollment.find(query)
        .populate("contactId", "fullName phone normalizedPhone email")
        .populate("campaignId", "name steps isActive")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Enrollment.countDocuments(query),
      Enrollment.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    const stats = statusCounts.reduce(
      (acc, row) => {
        if (row._id) acc[row._id] = row.count;
        acc.total += row.count;
        return acc;
      },
      { total: 0, active: 0, completed: 0, stopped: 0, paused: 0, replied: 0, failed: 0 }
    );

    return res.status(200).json({
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
        hasPrevPage: page > 1,
      },
      stats,
      filters: {
        status: query.status || "all",
        search,
        searchTruncated,
        searchCap: CONTACT_MATCH_CAP,
      },
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch enrollments",
    });
  }
}

export async function getEnrollmentByContact(req, res) {
  try {
    const { contactId } = req.params;

    const item = await Enrollment.findOne({ contactId })
      .populate("contactId", "fullName phone normalizedPhone email")
      .populate("campaignId", "name steps isActive")
      .sort({ createdAt: -1 })
      .lean();

    if (!item) {
      return res.status(404).json({ message: "Enrollment not found" });
    }

    return res.status(200).json(item);
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch enrollment",
    });
  }
}

// Manually pause / resume / stop an enrollment from the UI.
// - resume (active): re-arms nextSendAt so the worker picks it up
// - pause: clears nextSendAt (worker skips it) but keeps progress
// - stop: terminal manual stop
export async function updateEnrollmentStatus(req, res) {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid enrollment id" });
    }

    const allowed = ["active", "paused", "stopped"];
    if (!allowed.includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }

    const current = await Enrollment.findById(id).lean();
    if (!current) {
      return res.status(404).json({ message: "Enrollment not found" });
    }

    const update = { status };
    if (status === "active") {
      // currentStep stays on the last step once a contact has finished, so
      // resuming would send them that last text a second time.
      if (current.status === "completed") {
        return res.status(400).json({
          message: "This contact has finished the campaign, so there is nothing to resume.",
        });
      }
      update.stopReason = "";
      if (current.status === "paused" && current.awaitingDelivery?.messageId) {
        // Paused while the last text was still out for delivery: go back to
        // waiting. The delivery sweep then schedules the next step with its
        // full delay instead of sending it right now.
        update.nextSendAt = null;
      } else {
        update.nextSendAt = new Date();
        if (current.stopReason === "send_not_recorded") {
          // Already on the next step (see updateAfterUnsavedSend): keep its
          // delay, counted from when the unsaved text went out.
          const { delayMs, notBefore } = current.awaitingDelivery || {};
          update.nextSendAt = new Date(
            Math.max(
              Date.now(),
              new Date(current.lastSentAt || 0).getTime() + (Number(delayMs) || 0),
              new Date(notBefore || 0).getTime()
            )
          );
        }
        update["awaitingDelivery.messageId"] = null;
      }
    } else if (status === "paused") {
      update.nextSendAt = null;
      update.stopReason = "manual_pause";
    } else if (status === "stopped") {
      update.nextSendAt = null;
      update.stopReason = "manual";
    }

    const enrollment = await Enrollment.findByIdAndUpdate(
      id,
      { $set: update },
      { new: true }
    )
      .populate("contactId", "fullName phone normalizedPhone email")
      .populate("campaignId", "name steps isActive");

    if (!enrollment) {
      return res.status(404).json({ message: "Enrollment not found" });
    }

    await createSystemLog({
      level: "info",
      category: "automation",
      event: `enrollment_${status}`,
      message: `Enrollment manually set to ${status}`,
      enrollmentId: enrollment._id,
      contactId: enrollment.contactId?._id,
      campaignId: enrollment.campaignId?._id,
    });

    return res.status(200).json({ message: `Enrollment ${status}`, item: enrollment });
  } catch (error) {
    return res.status(500).json({ message: "Failed to update enrollment" });
  }
}