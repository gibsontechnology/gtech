import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export async function verifyCertificate(number) {
  const [record] = await prisma.$queryRawUnsafe(
    `SELECT ct.certificate_number,ct.issued_at,ct.revoked_at,c.title course_title,c.instructor_name,
       c.estimated_hours,c.level,NULLIF(TRIM(u.full_name),'') recipient_name
     FROM certificates ct JOIN courses c ON c.id=ct.course_id JOIN users u ON u.id=ct.user_id
     WHERE ct.certificate_number=$1`, number,
  );
  if (!record) throw new HttpError(404, 'Certificate not found');
  if (record.revoked_at) return { valid: false, certificate_number: record.certificate_number, revoked_at: record.revoked_at };
  return { valid: true, ...record };
}

export async function revokeCertificate(courseId, certificateNumber, actorId, reason) {
  const [record] = await prisma.$queryRawUnsafe(
    `UPDATE certificates SET revoked_at=COALESCE(revoked_at,NOW()),
      revoked_by=CASE WHEN revoked_at IS NULL THEN $3::uuid ELSE revoked_by END,
      revocation_reason=COALESCE(revocation_reason,$4)
     WHERE course_id=$1::uuid AND certificate_number=$2 RETURNING certificate_number,revoked_at`,
    courseId, certificateNumber, actorId, reason,
  );
  if (!record) throw new HttpError(404, 'Certificate not found');
  return record;
}

export function listCourseCertificates(courseId) {
  return prisma.$queryRawUnsafe(
    `SELECT ct.certificate_number,ct.issued_at,ct.revoked_at,COALESCE(NULLIF(TRIM(u.full_name),''),u.email) learner_name
     FROM certificates ct JOIN users u ON u.id=ct.user_id WHERE ct.course_id=$1::uuid
     ORDER BY ct.issued_at DESC,ct.id LIMIT 200`, courseId,
  );
}
