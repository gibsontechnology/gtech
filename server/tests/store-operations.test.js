import { expect, it, vi } from 'vitest';
import { probeProvider } from '../src/services/store-provider-health.js';
import { qtiChoiceItem } from '../src/services/quiz-qti.js';

it('reports provider connectivity without exposing provider response or errors', async () => {
  const check = vi.fn().mockRejectedValueOnce(new Error('Private provider error')).mockResolvedValueOnce('Private credential');
  expect(await probeProvider('stripe', { configured: () => false, check })).toEqual({
    provider: 'stripe', status: 'unconfigured', latency_ms: 0,
  });
  expect(check).not.toHaveBeenCalled();
  expect(await probeProvider('stripe', { configured: () => true, check })).toEqual({
    provider: 'stripe', status: 'unavailable', latency_ms: expect.any(Number),
  });
  expect(await probeProvider('stripe', { configured: () => true, check })).toEqual({
    provider: 'stripe', status: 'reachable', latency_ms: expect.any(Number),
  });
});

const question = { id: 'example', question_text: 'Which symbols match <A> & B?', options: ['<A>', 'B', 'Other'],
  is_multi_select: true, correct_answer_indices: [0, 1], max_points: 1 };

it('exports a QTI choice item with an exact answer key and escaped text', () => {
  const xml = qtiChoiceItem(question);
  expect(xml).toContain('cardinality="multiple"');
  expect(xml).toContain('<qti-value>choice-1</qti-value><qti-value>choice-2</qti-value>');
  expect(xml).toContain('Which symbols match &lt;A&gt; &amp; B?');
  expect(xml).toContain('<qti-simple-choice identifier="choice-1">&lt;A&gt;</qti-simple-choice>');
  expect(() => qtiChoiceItem({ ...question, correct_answer_indices: [0,0] })).toThrow('complete choice response');
});
