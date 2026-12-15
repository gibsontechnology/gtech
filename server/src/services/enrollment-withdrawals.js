import { prisma } from '../lib/prisma.js';
import { HttpError } from '../lib/http-error.js';

export function withdrawEnrollment(enrollmentId, userId, reason = null) {
  return prisma.$transaction(async (tx) => {
    const [enrollment] = await tx.$queryRawUnsafe(
      `SELECT id,status,withdrawn_at,withdrawal_reason FROM enrollments WHERE id=$1::uuid FOR UPDATE`,
      enrollmentId,
    );
    if (!enrollment) throw new HttpError(404, 'Enrollment not found');
    if (enrollment.status === 'dropped') return enrollment;
    if (enrollment.status !== 'active') throw new HttpError(409, 'Only active enrollments can be withdrawn.');

    const [withdrawn] = await tx.$queryRawUnsafe(
      `UPDATE enrollments SET status='dropped',withdrawn_at=NOW(),withdrawn_by=$2::uuid,
       withdrawal_reason=$3 WHERE id=$1::uuid RETURNING id,status,withdrawn_at,withdrawal_reason`,
      enrollmentId, userId, reason,
    );
    return withdrawn;
  });
}
