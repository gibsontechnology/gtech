import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { LearnerCohorts } from '../app/components/course/CourseCohorts';
import { LearningRecommendations } from '../app/components/course/LearningRecommendations';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn() } }));

it('links a practice recommendation to its specific lesson', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ lessons: [{
    course_id: 'science', course_title: 'Science', lesson_id: 'measurement', lesson_title: 'Measurement',
    reason: 'retry', skill: 'Data collection',
  }], paths: [] });
  render(<MemoryRouter><LearningRecommendations /></MemoryRouter>);
  const link = await screen.findByRole('link', { name: /measurement/i });
  expect(link).toHaveAttribute('href', '/courses/science/learn/measurement');
  expect(link).toHaveTextContent('Review and try again');
});

it('shows member announcements and upcoming sessions in My Learning', async () => {
  vi.mocked(api.get).mockResolvedValueOnce([{
    id: 'cohort', title: 'Summer group', course_title: 'Science', posts: [
      { id: 'announcement', kind: 'announcement', title: 'Prepare your notes', body: 'Read chapter one' },
      { id: 'event', kind: 'live_session', title: 'Lab', starts_at: new Date(Date.now() + 60_000).toISOString(),
        ends_at: new Date(Date.now() + 3600_000).toISOString(), meeting_url: 'https://example.test/lab' },
    ],
  }]);
  render(<LearnerCohorts />);
  fireEvent.click(await screen.findByText('Science · Summer group'));
  expect(screen.getByText('Prepare your notes')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open meeting link' })).toHaveAttribute('href', 'https://example.test/lab');
});
