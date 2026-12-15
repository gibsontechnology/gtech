import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { LessonDiscussion } from '../app/components/course/LessonDiscussion';
import { DiscussionInbox } from '../app/components/course/DiscussionInbox';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
const reply = { id: 'reply', user_id: 'another', author_name: 'Another learner', content: 'A reply', created_at: '2026-12-14T12:00Z', replies: [] };

it('can reply to a reply and mention another existing participant', async () => {
  const roots = [{ ...reply, id: 'root', user_id: 'original', author_name: 'Original author', content: 'A question', replies: [reply] }];
  vi.mocked(api.get).mockResolvedValue(roots);
  vi.mocked(api.post).mockResolvedValue({});
  render(<LessonDiscussion courseId="course" lessonId="lesson" />);
  const buttons = await screen.findAllByRole('button', { name: 'Reply' });
  fireEvent.click(buttons[1]);
  fireEvent.change(screen.getByRole('textbox', { name: 'Reply to Another learner' }), { target: { value: 'Following up' } });
  fireEvent.click(screen.getByText('Mention participants'));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Original author' }));
  fireEvent.click(screen.getByRole('button', { name: 'Post reply' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/courses/course/lessons/lesson/comments', {
    content: 'Following up', parent_comment_id: 'reply', mention_ids: ['original'],
  }));
});

it('opens an instructor discussion from the inbox and marks a notice read', async () => {
  vi.mocked(api.get).mockResolvedValue({ unread: 1, items: [{
    comment_id: 'reply', kind: 'mention', created_at: '2026-12-14T12:00Z', read_at: null,
    author_name: 'Learner', lesson_title: 'Vectors', course_id: 'course', lesson_id: 'lesson', staff_only: true,
  }] });
  vi.mocked(api.patch).mockResolvedValue(undefined);
  render(<MemoryRouter><DiscussionInbox /></MemoryRouter>);
  fireEvent.click(await screen.findByText(/Discussion inbox.*1 unread/));
  expect(screen.getByRole('link', { name: 'Learner mentioned you in Vectors' })).toHaveAttribute(
    'href', '/admin/courses/course/builder?lesson=lesson&view=discussion#discussion-reply',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mark read', exact: true }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark read', exact: true })).not.toBeInTheDocument());
  expect(api.patch).toHaveBeenCalledWith('/courses/my/discussion-inbox/read', { comment_id: 'reply' });
});
