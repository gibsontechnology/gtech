import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

const namespace = 'http://www.imsglobal.org/xsd/imsqtiasi_v3p0';
const escape = value => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(
  /[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character],
);

export function qtiChoiceItem(row) {
  if (row.partial_credit || (row.max_points ?? 1) !== 1) {
    throw new HttpError(409, 'QTI choice export requires a one-point, all-or-nothing item.');
  }
  const correct = row.is_multi_select ? row.correct_answer_indices : [row.correct_answer_index];
  if (!Array.isArray(row.options) || row.options.length < 2 || !correct?.length ||
      correct.some(index => !Number.isInteger(index) || index < 0 || index >= row.options.length)) {
    throw new HttpError(409, 'This item does not have a complete choice response.');
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item xmlns="${namespace}" identifier="item-${escape(row.id)}"
  title="${escape(row.question_text.slice(0,120))}" adaptive="false" time-dependent="false">
  <qti-response-declaration identifier="RESPONSE" cardinality="${row.is_multi_select ? 'multiple' : 'single'}" base-type="identifier">
    <qti-correct-response>${correct.map(index => `<qti-value>choice-${index + 1}</qti-value>`).join('')}</qti-correct-response>
  </qti-response-declaration>
  <qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
  <qti-item-body>
    <qti-choice-interaction response-identifier="RESPONSE" shuffle="false" max-choices="${row.is_multi_select ? 0 : 1}">
      <qti-prompt>${escape(row.question_text)}</qti-prompt>
      ${row.options.map((option, index) => `<qti-simple-choice identifier="choice-${index + 1}">${escape(option)}</qti-simple-choice>`).join('\n      ')}
    </qti-choice-interaction>
  </qti-item-body>
  <qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml"/>
</qti-assessment-item>
`;
}

export async function exportQuizQuestion(id) {
  const [row] = await prisma.$queryRawUnsafe(
    `SELECT q.* FROM quiz_questions q JOIN assessments a ON a.id=q.assessment_id
     WHERE q.id=$1::uuid AND a.assessment_type='quiz'`, id,
  );
  if (!row) throw new HttpError(404, 'Quiz question not found.');
  return qtiChoiceItem(row);
}
