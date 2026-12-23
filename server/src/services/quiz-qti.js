import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export const qtiItemNamespace = 'http://www.imsglobal.org/xsd/imsqtiasi_v3p0';
export const qtiTemplateBase = 'https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/';
const escape = value => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(
  /[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character],
);

export function qtiChoiceItem(row) {
  const points = row.max_points ?? 1;
  const correct = row.is_multi_select ? row.correct_answer_indices : [row.correct_answer_index];
  if (!Array.isArray(row.options) || row.options.length < 2 || row.options.length > 50 || !correct?.length ||
      new Set(correct).size !== correct.length ||
      correct.some(index => !Number.isInteger(index) || index < 0 || index >= row.options.length) ||
      !Number.isInteger(points) || points < 1 || points > 100 || (row.partial_credit && !row.is_multi_select)) {
    throw new HttpError(409, 'This item does not have a complete choice response.');
  }
  let mapping = '';
  let processing = `<qti-response-processing template="${qtiTemplateBase}match_correct.xml"/>`;
  if (row.partial_credit) {
    const perChoice = points / correct.length;
    mapping = `<qti-mapping lower-bound="0" upper-bound="${points}" default-value="${-perChoice}">
      ${correct.map(index => `<qti-map-entry map-key="choice-${index + 1}" mapped-value="${perChoice}"/>`).join('')}
    </qti-mapping>`;
    processing = `<qti-response-processing template="${qtiTemplateBase}map_response.xml"/>`;
  } else if (points !== 1) {
    processing = `<qti-response-processing><qti-response-condition>
    <qti-response-if><qti-match><qti-variable identifier="RESPONSE"/><qti-correct identifier="RESPONSE"/></qti-match>
      <qti-set-outcome-value identifier="SCORE"><qti-base-value base-type="float">${points}</qti-base-value></qti-set-outcome-value>
    </qti-response-if>
    <qti-response-else><qti-set-outcome-value identifier="SCORE"><qti-base-value base-type="float">0</qti-base-value></qti-set-outcome-value></qti-response-else>
  </qti-response-condition></qti-response-processing>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item xmlns="${qtiItemNamespace}" identifier="item-${escape(row.id)}"
  title="${escape(row.question_text.slice(0,120))}" adaptive="false" time-dependent="false">
  <qti-response-declaration identifier="RESPONSE" cardinality="${row.is_multi_select ? 'multiple' : 'single'}" base-type="identifier">
    <qti-correct-response>${correct.map(index => `<qti-value>choice-${index + 1}</qti-value>`).join('')}</qti-correct-response>
    ${mapping}
  </qti-response-declaration>
  <qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float" normal-maximum="${points}"/>
  <qti-item-body>
    <qti-choice-interaction response-identifier="RESPONSE" shuffle="false" max-choices="${row.is_multi_select ? 0 : 1}">
      <qti-prompt>${escape(row.question_text)}</qti-prompt>
      ${row.options.map((option, index) => `<qti-simple-choice identifier="choice-${index + 1}">${escape(option)}</qti-simple-choice>`).join('\n      ')}
    </qti-choice-interaction>
  </qti-item-body>
  ${processing}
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
