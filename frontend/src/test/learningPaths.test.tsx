import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';
import { LearningPathDetail } from '../app/pages/courses/learning-paths';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

it('joins the path, keeps locked courses closed, and opens the available step', async () => {
  const path = {
    id: 'path', title: 'Learning path', description: '', joined_at: null, published: true, revision: 2,
    completed: 0, next_step: 0,
    steps: [
      { title: 'Fundamentals', course_id: 'first', requires_previous: false, status: 'ready' },
      { title: 'Practice', course_id: 'second', requires_previous: true, status: 'locked' },
    ],
  };
  vi.mocked(api.get).mockResolvedValueOnce(path).mockResolvedValueOnce({ course_id: 'first', enrolled: false });
  vi.mocked(api.post).mockResolvedValueOnce({ ...path, joined_at: '2026-12-14T12:00:00Z' });
  render(<MemoryRouter initialEntries={['/courses/paths/path']}><Routes>
    <Route path="/courses/paths/:pathId" element={<LearningPathDetail />} />
    <Route path="/courses/first" element={<h1>First course</h1>} />
  </Routes></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Join path' }));
  expect(await screen.findByText('Complete the previous course first')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'View course' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Continue path' }));
  expect(await screen.findByRole('heading', { name: 'First course' })).toBeInTheDocument();
  expect(api.get).toHaveBeenLastCalledWith('/courses/paths/path/steps/0?revision=2');
});
