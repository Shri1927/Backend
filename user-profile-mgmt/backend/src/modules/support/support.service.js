import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { PAN_REGEX } from '../../utils/normalizers.js';

/**
 * Reject obvious PAN patterns in free-text support submissions.
 */
function ensureNoSensitivePiiInText(text) {
  const upper = String(text).toUpperCase();
  const tokens = upper.split(/\s+/);
  for (const t of tokens) {
    const clean = t.replace(/[^A-Z0-9]/g, '');
    if (PAN_REGEX.test(clean)) {
      throw new AppError(
        'Please do not include your full PAN in support descriptions.',
        422,
        'SENSITIVE_DATA_NOT_ALLOWED',
      );
    }
  }
}

/**
 * 27. Client submits a support request.
 */
export async function createClientSupport({ userId, applicationId, category, description }) {
  ensureNoSensitivePiiInText(description);

  const record = await prisma.supportRecord.create({
    data: {
      userId,
      applicationId,
      createdBy: userId,
      issueCategory: category,
      issueDescription: description,
    },
  });

  return {
    supportId: record.id,
    category: record.issueCategory,
    description: record.issueDescription,
    createdAt: record.createdAt,
    resolvedAt: record.resolvedAt,
  };
}

/**
 * 28. List own support records (internal resolution notes omitted for clients).
 */
export async function listClientSupport({ userId, applicationId, page, limit }) {
  const where = { userId, applicationId };
  const [totalRecords, rows] = await Promise.all([
    prisma.supportRecord.count({ where }),
    prisma.supportRecord.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((r) => ({
      supportId: r.id,
      category: r.issueCategory,
      description: r.issueDescription,
      createdAt: r.createdAt,
      resolvedAt: r.resolvedAt,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

