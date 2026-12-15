import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AssignmentViewer } from '../app/components/course/AssignmentViewer';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn(), post: vi.fn(), postForm: vi.fn() } }));

it('uploads a file-only assignment and displays the saved private attachment', async () => {
  vi.mocked(api.get).mockResolvedValueOnce(null);
  vi.mocked(api.postForm).mockResolvedValueOnce({
    id: 'submission', revision: 1, submitted_at: '2026-12-14T12:00:00Z',
    status: 'submitted', submission_text: '', rubric: [],
    attachments: [{ id: 'attachment', filename: 'answer.txt', size_bytes: 1 }],
  });
  render(<AssignmentViewer assessment={{
    id: 'assignment', lesson_id: 'lesson', assessment_type: 'assignment', title: 'Project reflection',
    is_mandatory: true, order_index: 0,
  }} />);
  const input = await screen.findByLabelText(/^Attachments/);
  const file = new File(['A'], 'answer.txt', { type: 'text/plain' });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit Assignment' }));

  expect(await screen.findByRole('button', { name: 'Download answer.txt' })).toBeInTheDocument();
  const [path, body] = vi.mocked(api.postForm).mock.calls[0];
  expect(path).toBe('/courses/assessments/assignment/submissions');
  expect(body.getAll('attachments')).toEqual([file]);
  expect(body.get('submission')).toBe('');
});
