import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '../app/utils/api';
import { QuizPlayer } from '../app/components/course/QuizPlayer';

vi.mock('../app/utils/api', () => ({ api: { post: vi.fn() } }));

it('resumes a timed quiz and submits only the current answer using the session endpoint', async () => {
  vi.mocked(api.post)
    .mockResolvedValueOnce({
      id: 'session',
      question: { id: 'second', question_text: 'Second question', options: ['A', 'B'] },
      question_index: 1,
      question_count: 2,
      server_time: '2026-12-14T12:00:00Z',
      quiz_deadline: '2026-12-14T12:01:00Z',
      question_deadline: '2026-12-14T12:00:20Z',
    })
    .mockResolvedValueOnce({
      id: 'session',
      result: { score_percent: 100, passed: true, attempt_number: 1, attempts_remaining: 0, results: [] },
    });
  const onComplete = vi.fn();
  render(<QuizPlayer assessment={{
    id: 'assessment', lesson_id: 'lesson', assessment_type: 'quiz', title: 'Timed Quiz',
    is_mandatory: true, time_limit_minutes: 5, time_per_question_seconds: 30, order_index: 0,
    questions: [],
  }} onComplete={onComplete} />);

  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Start or resume quiz' }));
  expect(await screen.findByText('Question 2 of 2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'A' }));
  fireEvent.click(screen.getByRole('button', { name: 'Submit Quiz' }));
  expect(await screen.findByText('Quiz Passed!')).toBeInTheDocument();
  expect(api.post).toHaveBeenNthCalledWith(2, '/courses/assessments/assessment/timed-session/session/answer', {
    question_index: 1, answer: 0,
  });
  expect(onComplete).toHaveBeenCalledWith(100, true);
});
