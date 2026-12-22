// contactController.js → contact listing and detail

// Work: Manages stored contacts.

    // Usually does:
    // get all contacts
    // search contacts
    // filter contacts
    // paginate contacts
    // get one contact by ID
// In FDGSMS:

// This powers the Contacts page where you browse, search, and inspect contacts.


import mongoose from "mongoose";
import Contact from "../models/Contact.js";
import { escapeRegex } from "../utils/regex.js";
import { findDoNotText, removeFromDoNotText } from "../services/doNotTextService.js";
import { applyNameEdit } from "../utils/contactNames.js";
import {
  normalizeEnrolledParam,
  buildContactListPipeline,
  readFacetResult,
} from "../utils/contactEnrollmentFilter.js";
import { createSystemLog } from "../services/systemLogService.js";

export async function getContacts(req, res) {
  try {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 999);
    const skip = (page - 1) * limit;

    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();

    const query = { isDeleted: false };

    if (status && status !== "all") {
      query.status = status;
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      query.$or = [
        { firstName: regex },
        { lastName: regex },
        { fullName: regex },
        { email: regex },
        { phone: regex },
        { normalizedPhone: regex },
      ];
    }

    // P8: ?enrolled=no lists contacts that are in no campaign at all.
    const enrolled = normalizeEnrolledParam(req.query.enrolled);
    if (enrolled === null) {
      return res.status(400).json({ message: "enrolled must be all, yes or no" });
    }

    let items;
    let total;

    if (enrolled === "all") {
      // Unchanged fast path: no anti-join when nothing asks for one.
      [items, total] = await Promise.all([
        Contact.find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        Contact.countDocuments(query),
      ]);
    } else {
      const result = await Contact.aggregate(
        buildContactListPipeline({ match: query, enrolled, skip, limit })
      );
      ({ items, total } = readFacetResult(result));
    }

    return res.status(200).json({
      items,
      filters: { enrolled },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
        hasPrevPage: page > 1,
      },
      filters: {
        search,
        status: status || "all",
      },
    });
  } catch (error) {
    console.error("Get contacts error:", error);
    return res.status(500).json({
      message: "Failed to fetch contacts",
    });
  }
}

// Add, remove, or replace tags on multiple contacts at once (bulk select in the inbox).
export async function bulkUpdateTags(req, res) {
  try {
    const { contactIds, tags, mode = "add" } = req.body || {};

    if (!Array.isArray(contactIds) || contactIds.length === 0) {
      return res.status(400).json({ message: "contactIds is required" });
    }

    if (!Array.isArray(tags) || tags.length === 0) {
      return res.status(400).json({ message: "tags is required" });
    }

    const validIds = contactIds.filter((id) => mongoose.isValidObjectId(id));
    const cleanTags = [
      ...new Set(tags.map((t) => String(t).trim()).filter(Boolean)),
    ];

    if (!validIds.length) {
      return res.status(400).json({ message: "No valid contact ids provided" });
    }

    if (!cleanTags.length) {
      return res.status(400).json({ message: "No valid tags provided" });
    }

    let update;
    if (mode === "remove") {
      update = { $pull: { tags: { $in: cleanTags } } };
    } else if (mode === "set") {
      update = { $set: { tags: cleanTags } };
    } else {
      update = { $addToSet: { tags: { $each: cleanTags } } };
    }

    const result = await Contact.updateMany(
      { _id: { $in: validIds } },
      update
    );

    return res.json({
      message: "Tags updated",
      modified: result.modifiedCount || 0,
    });
  } catch (error) {
    console.error("bulkUpdateTags error:", error);
    res.status(500).json({ message: "Failed to update tags" });
  }
}

export async function getContactById(req, res) {
  try {
    const { id } = req.params;

    const contact = await Contact.findOne({
      _id: id,
      isDeleted: false,
    }).lean();

    if (!contact) {
      return res.status(404).json({
        message: "Contact not found",
      });
    }

    const listed = await findDoNotText(contact.normalizedPhone);
    return res.status(200).json({
      ...contact,
      doNotText: listed
        ? {
            since: listed.createdAt,
            errorCode: listed.errorCode,
            errorMessage: listed.errorMessage,
            campaignId: listed.campaignId,
            stepNumber: listed.stepNumber,
          }
        : null,
    });
  } catch (error) {
    console.error("Get contact by id error:", error);
    return res.status(500).json({
      message: "Failed to fetch contact details",
    });
  }
}

// DELETE /api/contacts/:id/do-not-text → take the contact's number off the
// do-not-text list by hand, e.g. after they changed carrier (campaign plan Q8c).
export async function removeContactFromDoNotText(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid contact id" });
    }

    const contact = await Contact.findOne({ _id: id, isDeleted: false }).lean();
    if (!contact) {
      return res.status(404).json({ message: "Contact not found" });
    }

    const removed = await removeFromDoNotText(contact.normalizedPhone, {
      contactId: contact._id,
      by: req.user?.email || "admin",
    });
    if (!removed) {
      return res.status(404).json({ message: "This number is not on the do-not-text list" });
    }

    return res.status(200).json({ message: "Removed from the do-not-text list" });
  } catch (error) {
    console.error("removeContactFromDoNotText error:", error);
    return res.status(500).json({ message: "Failed to update the do-not-text list" });
  }
}
// P9: correct a name that came in wrong from a spreadsheet. Campaign steps
// greet the contact by firstName, so until now a bad import meant every
// remaining step went out with the wrong name and no way to fix it.
export async function updateContactName(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid contact id" });
    }

    const patch = {};
    for (const field of ["firstName", "lastName", "fullName"]) {
      if (field in req.body) {
        if (typeof req.body[field] !== "string") {
          return res.status(400).json({ message: `${field} must be text` });
        }
        if (req.body[field].length > 200) {
          return res.status(400).json({ message: `${field} is too long` });
        }
        patch[field] = req.body[field];
      }
    }

    if (!Object.keys(patch).length) {
      return res.status(400).json({ message: "Nothing to change" });
    }

    const contact = await Contact.findOne({ _id: id, isDeleted: false }).lean();
    if (!contact) {
      return res.status(404).json({ message: "Contact not found" });
    }

    const next = applyNameEdit(contact, patch);

    // A contact with no name at all would send "Hi ," so the first name has
    // to survive the edit.
    if (!next.firstName && !next.fullName) {
      return res.status(400).json({ message: "A contact needs a first name or a full name" });
    }

    const changed = ["firstName", "lastName", "fullName"].filter(
      (f) => (contact[f] || "") !== next[f]
    );

    if (!changed.length) {
      return res.status(200).json({ contact, changed: [] });
    }

    const updated = await Contact.findByIdAndUpdate(
      id,
      { $set: next },
      { new: true, runValidators: true }
    ).lean();

    await createSystemLog({
      level: "info",
      category: "contact",
      event: "contact_name_edited",
      message: `Contact name edited: ${changed.join(", ")}`,
      contactId: contact._id,
      metadata: {
        changed,
        before: { firstName: contact.firstName, lastName: contact.lastName, fullName: contact.fullName },
        after: { firstName: next.firstName, lastName: next.lastName, fullName: next.fullName },
      },
    });

    return res.status(200).json({ contact: updated, changed });
  } catch (error) {
    console.error("updateContactName error:", error);
    return res.status(500).json({ message: "Failed to update the contact" });
  }
}
