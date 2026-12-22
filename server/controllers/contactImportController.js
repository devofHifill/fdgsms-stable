// contactImportController.js → upload contacts

// Work: Handles file import of contacts.

    // Usually does:
    // receive CSV/XLSX upload
    // parse rows
    // validate required fields
    // normalize phone numbers
    // detect duplicates
    // preview valid/invalid rows
    // import approved rows into DB
// In FDGSMS:

// This is the controller that powers your Upload / Import Contacts page.

import Contact from "../models/Contact.js";
import UploadBatch from "../models/UploadBatch.js";
import SuppressedNumber from "../models/SuppressedNumber.js";
import fs from "fs";
import {
  parseContactFile,
  readContactFileColumns,
} from "../utils/parseContactFile.js";
import { getPhoneValidationResult } from "../utils/phone.js";
import { normalizeImportedName } from "../utils/contactNames.js";
import AutomationSettings from "../models/AutomationSettings.js";
import { createSystemLog } from "../services/systemLogService.js";

// phone → "Previously undelivered (30006)" for every number on the list.
async function loadDoNotTextReasons() {
  const rows = await SuppressedNumber.find({}, { normalizedPhone: 1, errorCode: 1, _id: 0 }).lean();
  return new Map(
    rows.map((row) => [
      row.normalizedPhone,
      `Previously undelivered${row.errorCode ? ` (${row.errorCode})` : ""} — on the do-not-text list`,
    ])
  );
}

// P10 is behind a setting: see trimImportedFirstName on AutomationSettings.
// Missing settings means the default, which is on.
async function readNameOptions() {
  const settings = await AutomationSettings.findOne({ key: "default" })
    .select("trimImportedFirstName")
    .lean();
  return { trimFirstName: settings?.trimImportedFirstName !== false };
}

// The mapping arrives as a JSON string inside the multipart form.
function parseMappingField(raw) {
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error("Column mapping is invalid");
    err.statusCode = 400;
    throw err;
  }
}

export async function readColumns(req, res) {
  if (!req.file) {
    return res.status(400).json({ message: "No file uploaded" });
  }

  try {
    const columns = readContactFileColumns(req.file.path);
    return res.status(200).json(columns);
  } catch (error) {
    console.error("Read columns error:", error);
    return res.status(400).json({
      message: error.message || "Failed to read the file's columns",
    });
  } finally {
    // Only the headers were needed; the preview step uploads the file again.
    fs.promises.unlink(req.file.path).catch(() => {});
  }
}

export async function uploadPreview(req, res) {
  try {
    if (!req.file) {
      await createSystemLog({
        level: "warn",
        category: "upload",
        event: "upload_preview_missing_file",
        message: "Upload preview requested without a file",
      });

      return res.status(400).json({ message: "No file uploaded" });
    }

    const mapping = parseMappingField(req.body?.mapping);
    const parsedRows = parseContactFile(req.file.path, mapping);
    const nameOptions = await readNameOptions();

    const existingPhones = new Set(
      (
        await Contact.find(
          { isDeleted: false },
          { normalizedPhone: 1, _id: 0 }
        ).lean()
      ).map((item) => item.normalizedPhone)
    );

    // Do-not-text list (campaign plan C1, Q8b): shown as invalid, not imported.
    const doNotText = await loadDoNotTextReasons();

    const seenInFile = new Set();
    const validRows = [];
    const invalidRows = [];

    for (let i = 0; i < parsedRows.length; i += 1) {
      const raw = parsedRows[i];
      const phoneCheck = getPhoneValidationResult(raw.phone);
      const normalizedPhone = phoneCheck.normalizedPhone;
      // P10: only the first word goes in firstName, which is what the texts
      // greet people by. The rest stays on fullName.
      const { firstName, lastName, fullName } = normalizeImportedName(raw, nameOptions);

      const rowData = {
        rowNumber: i + 2,
        firstName,
        lastName,
        fullName,
        email: String(raw.email || "").trim().toLowerCase(),
        domainName: String(raw.domainName || "").trim().toLowerCase(),
        phone: String(raw.phone || "").trim(),
        normalizedPhone,
      };

      const errors = [];

      if (!phoneCheck.ok) {
        errors.push(phoneCheck.reason);
      }

      if (normalizedPhone && existingPhones.has(normalizedPhone)) {
        errors.push("Phone already exists in database");
      }

      if (normalizedPhone && doNotText.has(normalizedPhone)) {
        errors.push(doNotText.get(normalizedPhone));
      }

      if (normalizedPhone && seenInFile.has(normalizedPhone)) {
        errors.push("Duplicate phone in uploaded file");
      }

      if (!fullName) {
        errors.push("Name is missing");
      }

      if (errors.length > 0) {
        invalidRows.push({
          ...rowData,
          errors,
        });
      } else {
        validRows.push(rowData);
        seenInFile.add(normalizedPhone);
      }
    }

    const duplicateRowsCount = invalidRows.filter((row) =>
      row.errors.some(
        (e) =>
          e.toLowerCase().includes("duplicate") ||
          e.toLowerCase().includes("already exists")
      )
    ).length;

    const batch = await UploadBatch.create({
      originalFileName: req.file.originalname,
      storedFileName: req.file.filename,
      mimeType: req.file.mimetype,
      totalRows: parsedRows.length,
      validRows: validRows.length,
      invalidRows: invalidRows.length,
      duplicateRows: duplicateRowsCount,
      status: "previewed",
    });

    await createSystemLog({
      level: "info",
      category: "upload",
      event: "upload_preview_generated",
      message: "Upload preview generated",
      metadata: {
        originalFileName: req.file.originalname,
        storedFileName: req.file.filename,
        mimeType: req.file.mimetype,
        totalRows: parsedRows.length,
        validRows: validRows.length,
        invalidRows: invalidRows.length,
        duplicateRows: duplicateRowsCount,
        batchId: batch._id,
      },
    });

    return res.status(200).json({
      message: "Preview generated successfully",
      batchId: batch._id,
      summary: {
        totalRows: parsedRows.length,
        validRows: validRows.length,
        invalidRows: invalidRows.length,
        duplicateRows: duplicateRowsCount,
      },
      validRows,
      invalidRows,
    });
  } catch (error) {
    console.error("Upload preview error:", error);

    await createSystemLog({
      level: "error",
      category: "upload",
      event: "upload_preview_failed",
      message: error.message || "Failed to generate upload preview",
      metadata: {
        fileName: req.file?.originalname || "",
        storedFileName: req.file?.filename || "",
      },
    });

    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to generate upload preview",
    });
  } finally {
    // The file holds contact PII and isn't needed after parsing: the import
    // step receives the rows back from the client, not from disk.
    if (req.file?.path) {
      await fs.promises.unlink(req.file.path).catch(() => {});
    }
  }
}

export async function importContacts(req, res) {
  try {
    const { batchId, validRows } = req.body;

    if (!batchId) {
      await createSystemLog({
        level: "warn",
        category: "upload",
        event: "contacts_import_missing_batch_id",
        message: "Contacts import requested without batchId",
      });

      return res.status(400).json({ message: "batchId is required" });
    }

    if (!Array.isArray(validRows) || validRows.length === 0) {
      await createSystemLog({
        level: "warn",
        category: "upload",
        event: "contacts_import_missing_rows",
        message: "Contacts import requested without validRows",
        metadata: { batchId },
      });

      return res.status(400).json({
        message: "No valid rows provided for import",
      });
    }

    const batch = await UploadBatch.findById(batchId);

    if (!batch) {
      await createSystemLog({
        level: "warn",
        category: "upload",
        event: "contacts_import_batch_not_found",
        message: "Contacts import failed because upload batch was not found",
        metadata: { batchId },
      });

      return res.status(404).json({ message: "Upload batch not found" });
    }

    const existingPhones = new Set(
      (
        await Contact.find(
          { isDeleted: false },
          { normalizedPhone: 1, _id: 0 }
        ).lean()
      ).map((item) => item.normalizedPhone)
    );

    const doNotText = await loadDoNotTextReasons();

    const nameOptions = await readNameOptions();

    const seenInImport = new Set();
    const docs = [];
    const failedRows = [];

    for (const row of validRows) {
      // Applied again here, not only in the preview: these rows come back
      // from the client, so the preview's version of them is not guaranteed.
      const { firstName, lastName, fullName } = normalizeImportedName(row, nameOptions);
      const email = String(row.email || "").trim().toLowerCase();
      const domainName = String(row.domainName || "").trim().toLowerCase();
      const phone = String(row.phone || "").trim();

      const phoneCheck = getPhoneValidationResult(phone);
      const normalizedPhone = phoneCheck.normalizedPhone;

      const errors = [];

      if (!phoneCheck.ok) {
        errors.push(phoneCheck.reason);
      }

      if (!fullName) {
        errors.push("Name is missing");
      }

      if (normalizedPhone && existingPhones.has(normalizedPhone)) {
        errors.push("Phone already exists in database");
      }

      if (normalizedPhone && doNotText.has(normalizedPhone)) {
        errors.push(doNotText.get(normalizedPhone));
      }

      if (normalizedPhone && seenInImport.has(normalizedPhone)) {
        errors.push("Duplicate phone in import payload");
      }

      if (errors.length > 0) {
        failedRows.push({
          rowNumber: row.rowNumber || null,
          phone,
          normalizedPhone,
          reason: errors.join(", "),
        });
        continue;
      }

      docs.push({
        firstName,
        lastName,
        fullName,
        email,
        domainName,
        phone,
        normalizedPhone,
        source: "upload",
        status: "new",
        uploadBatchId: batch._id,
      });

      seenInImport.add(normalizedPhone);
      existingPhones.add(normalizedPhone);
    }

    let insertedCount = 0;
    const insertedItems = [];

    // Campaign plan C5: a number whose contact was removed (soft-deleted, e.g.
    // by a campaign Stop) is brought back with the new sheet's details instead
    // of failing as a duplicate. Opt-outs and the do-not-text list still apply.
    const removedByPhone = new Map(
      (
        await Contact.find(
          { normalizedPhone: { $in: docs.map((d) => d.normalizedPhone) }, isDeleted: true },
          { _id: 1, normalizedPhone: 1, optedOut: 1 }
        ).lean()
      ).map((c) => [c.normalizedPhone, c])
    );
    let restoredCount = 0;

    for (const doc of docs) {
      try {
        const removed = removedByPhone.get(doc.normalizedPhone);
        if (removed) {
          const restored = await Contact.findByIdAndUpdate(
            removed._id,
            {
              $set: {
                ...doc,
                status: removed.optedOut ? "opted_out" : doc.status,
                isDeleted: false,
                deletedAt: null,
                deletedReason: "",
              },
            },
            { returnDocument: "after" }
          );
          insertedCount += 1;
          restoredCount += 1;
          insertedItems.push(restored);
          continue;
        }
        const created = await Contact.create(doc);
        insertedCount += 1;
        insertedItems.push(created);
      } catch (error) {
        failedRows.push({
          phone: doc.phone,
          normalizedPhone: doc.normalizedPhone,
          reason: error.code === 11000 ? "Duplicate contact" : error.message,
        });
      }
    }

    batch.importedRows = insertedCount;
    batch.status = failedRows.length ? "failed" : "imported";
    await batch.save();

    await createSystemLog({
      level: failedRows.length ? "warn" : "info",
      category: "upload",
      event: "contacts_import_completed",
      message: "Contacts import completed",
      metadata: {
        batchId: batch._id,
        originalFileName: batch.originalFileName || "",
        importedCount: insertedCount,
        restoredCount,
        failedCount: failedRows.length,
        totalRequestedRows: validRows.length,
        acceptedRows: docs.length,
        batchStatus: batch.status,
        insertedContactIds: insertedItems.map((item) => item._id),
        failedRows,
      },
    });

    return res.status(200).json({
      message: "Import completed",
      batchId: batch._id,
      importedCount: insertedCount,
      failedCount: failedRows.length,
      failedRows,
      items: insertedItems,
    });
  } catch (error) {
    console.error("Import contacts error:", error);

    await createSystemLog({
      level: "error",
      category: "upload",
      event: "contacts_import_failed",
      message: error.message || "Failed to import contacts",
      metadata: {
        batchId: req.body?.batchId || "",
      },
    });

    return res.status(500).json({
      message: error.message || "Failed to import contacts",
    });
  }
}