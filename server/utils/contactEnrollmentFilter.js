// contactEnrollmentFilter.js -> "imported but never enrolled" (P8).
//
// There is no flag on a contact saying whether it is in a campaign, so this
// is an anti-join against `enrollments`. Live holds ~56,700 enrollment rows,
// so the shape of the pipeline matters:
//
//   - the lookup is correlated and stops at the first hit ($limit 1), rather
//     than pulling every enrollment a contact has. `Enrollment.contactId` is
//     indexed, so each probe is an index seek;
//   - the upload-batch lookup runs AFTER $skip/$limit, so it touches one
//     page of contacts and not the whole collection;
//   - rows and the count come from one $facet, so the anti-join is paid for
//     once per request instead of twice.

export const ENROLLED_VALUES = ["all", "yes", "no"];

export function normalizeEnrolledParam(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "all";
  // Tolerate the spellings a URL is likely to carry.
  if (raw === "true" || raw === "1" || raw === "enrolled") return "yes";
  if (raw === "false" || raw === "0" || raw === "not-enrolled") return "no";
  return ENROLLED_VALUES.includes(raw) ? raw : null;
}

export function buildContactListPipeline({
  match,
  enrolled,
  skip = 0,
  limit = 10,
  sort = { createdAt: -1 },
}) {
  const pipeline = [{ $match: match }];

  if (enrolled === "yes" || enrolled === "no") {
    pipeline.push({
      $lookup: {
        from: "enrollments",
        let: { contactId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$contactId", "$$contactId"] } } },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: "enrollmentHit",
      },
    });

    pipeline.push({
      $match:
        enrolled === "no"
          ? { enrollmentHit: { $size: 0 } }
          : { "enrollmentHit.0": { $exists: true } },
    });
  }

  // One pass: the page of rows and the matching total together.
  pipeline.push({
    $facet: {
      items: [
        { $sort: sort },
        { $skip: skip },
        { $limit: limit },
        {
          $lookup: {
            from: "uploadbatches",
            localField: "uploadBatchId",
            foreignField: "_id",
            as: "uploadBatch",
            pipeline: [{ $project: { originalFileName: 1, createdAt: 1 } }],
          },
        },
        {
          $addFields: {
            uploadBatch: { $arrayElemAt: ["$uploadBatch", 0] },
          },
        },
        { $project: { enrollmentHit: 0 } },
      ],
      total: [{ $count: "value" }],
    },
  });

  return pipeline;
}

// $facet always returns one document; `total` is an empty array when nothing
// matched, which would otherwise read as undefined rather than 0.
export function readFacetResult(result) {
  const doc = Array.isArray(result) ? result[0] : null;
  return {
    items: doc?.items ?? [],
    total: doc?.total?.[0]?.value ?? 0,
  };
}
