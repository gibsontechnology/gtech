import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { Team } from '../app/pages/team';
import { Projects } from '../app/pages/projects';
import { ProjectOrgDetail } from '../app/pages/project-org-detail';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn() } }));
afterEach(() => vi.unstubAllGlobals());

it('builds the roster from saved team members only, including a member with no title', async () => {
  vi.mocked(api.get).mockClear().mockResolvedValueOnce([{ id: 'member', slug: 'john', full_name: 'John Gibson', title: '' }]);
  render(<MemoryRouter><Team /></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'John Gibson' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View profile' })).toHaveAttribute('href', '/team/john');
  expect(api.get).toHaveBeenCalledExactlyOnceWith('/team');
});

it('opens the clicked project at its own URL and loads that project by ID', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const first = { id: 'one', title: 'First initiative', description: 'First overview', tech_stack: [], contributor_name: 'John', contributor_slug: 'john', is_organizational: true };
  const second = { ...first, id: 'two', title: 'Second initiative', description: 'Second overview' };
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === '/team/projects/organizational') return [first, second];
    if (path === '/portfolio/projects') return [];
    if (path === '/team/projects/two') return second;
    throw new Error('Unexpected path');
  });
  render(<MemoryRouter initialEntries={['/projects']}><Routes>
    <Route path="/projects" element={<Projects />} />
    <Route path="/projects/:id" element={<ProjectOrgDetail />} />
  </Routes></MemoryRouter>);
  const link = await screen.findByRole('link', { name: 'View project: Second initiative' });
  expect(link).toHaveAttribute('href', '/projects/two');
  fireEvent.click(link);
  expect(await screen.findByRole('heading', { level: 1, name: 'Second initiative' })).toBeInTheDocument();
  expect(screen.getByText('Second overview')).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith('/team/projects/two');
});
