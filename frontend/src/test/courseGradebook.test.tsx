import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CourseGradebook } from '../app/components/course/CourseGradebook';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn(), patch: vi.fn() } }));

it('shows separate work statuses and saves a validated grading policy', async () => {
  const settings = { weights: { quiz: 60, assignment: 40, project: 0 }, mastery_threshold: 75, revision: 1 };
  const book = {
    settings, page: 1, page_size: 20, total: 1,
    assessments: [
      { id: 'essay', title: 'Essay', lesson_title: 'Lesson', section_title: 'Unit', category: 'assignment', required: true },
      { id: 'project', title: 'Project', lesson_title: 'Lesson', section_title: 'Unit', category: 'project', required: false },
    ],
    learners: [{
      id: 'learner', full_name: 'Example Learner', email: 'learner@example.test',
      weighted_score: 80, mastered: false, required_outstanding: 1,
      category_scores: { quiz: 80, assignment: null, project: null },
      statuses: { missing: 1, awaiting_grade: 1 },
      cells: [
        { assessment_id: 'essay', status: 'awaiting_grade', score_percent: null },
        { assessment_id: 'project', status: 'missing', score_percent: null },
      ],
    }],
  };
  vi.mocked(api.get).mockResolvedValue(book);
  vi.mocked(api.patch).mockResolvedValue({ ...settings, revision: 2 });
  render(<CourseGradebook courseId="course" open onOpenChange={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Results for Example Learner' }));
  expect(screen.getByText('Essay (required)')).toBeInTheDocument();
  expect(screen.getByText('Project', { selector: 'p' })).toBeInTheDocument();
  expect(screen.getByText('Awaiting grading', { selector: 'p' })).toBeInTheDocument();
  expect(screen.getByText('Missing', { selector: 'p' })).toBeInTheDocument();
  fireEvent.click(screen.getByText('Gradebook settings'));
  const save = screen.getByRole('button', { name: 'Save grading settings' });
  fireEvent.change(screen.getByLabelText('Quizzes weight (%)'), { target: { value: '70' } });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Assignments weight (%)'), { target: { value: '30' } });
  fireEvent.click(save);
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/courses/admin/course/gradebook/settings', {
    weights: { quiz: 70, assignment: 30, project: 0 }, mastery_threshold: 75, revision: 1,
  }));
});

it('shows recorded dropouts separately from inactive learners and displays mastery counts', async () => {
  const outcome = { total: 4, active: 2, completed: 1, inactive: 1, dropped: 1, average_progress: 60, dropout_rate: 25 };
  vi.mocked(api.get).mockImplementation(async (path) => path.endsWith('/engagement') ? {
    ...outcome,
    cohorts: [{ ...outcome, id: 'group', title: 'Group A' }],
    months: [{ ...outcome, month: '2026-12' }],
    competencies: [{ id: 'skill', title: 'Measurement', eligible: 3, demonstrated: 2, needs_mapping: false }],
  } : {
    settings: { weights: { quiz: 100, assignment: 0, project: 0 }, mastery_threshold: 70, revision: 0 },
    assessments: [], page: 1, page_size: 20, total: 0, learners: [],
  });
  render(<CourseGradebook courseId="course" open onOpenChange={() => {}} />);
  fireEvent.click(screen.getByText('Course engagement'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh engagement' }));
  expect(await screen.findByText('1 (25%)')).toBeInTheDocument();
  expect(screen.getByRole('rowheader', { name: 'Group A' })).toBeInTheDocument();
  expect(screen.getByRole('rowheader', { name: '2026-12' })).toBeInTheDocument();
  expect(screen.getByText('2 of 3 demonstrated (66.67%)')).toBeInTheDocument();
});

it('shows saved cohort outcomes and changes the report when a different month is selected', async () => {
  const outcome = { total: 2, active: 2, completed: 0, inactive: 0, dropped: 0, average_progress: 30, dropout_rate: 0 };
  const earlier = { ...outcome, active: 1, total: 1 };
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path.endsWith('/engagement/history')) return [
      { month: '2026-12', captured_at: '2026-12-01T00:15:00Z', report: {
        ...outcome, cohorts: [{ ...outcome, id: 'group', title: 'December group' }], competencies: [],
      } },
      { month: '2026-11', captured_at: '2026-11-01T00:15:00Z', report: {
        ...earlier, cohorts: [{ ...earlier, id: 'group', title: 'November group' }],
        competencies: [{ id: 'skill', title: 'Measurement', eligible: 1, demonstrated: 1, needs_mapping: false }],
      } },
    ];
    if (path.endsWith('/engagement')) return { ...outcome, months: [], cohorts: [], competencies: [] };
    return {
      settings: { weights: { quiz: 100, assignment: 0, project: 0 }, mastery_threshold: 70, revision: 0 },
      assessments: [], page: 1, page_size: 20, total: 0, learners: [],
      ...(path.includes('include_withdrawn=true') && { total: 1, learners: [{
        id: 'withdrawn', status: 'dropped', full_name: 'Withdrawn learner',
        weighted_score: 83, mastered: true, required_outstanding: 0, statuses: { missing: 0, awaiting_grade: 0 },
      }] }),
    };
  });
  render(<CourseGradebook courseId="course" open onOpenChange={() => {}} />);
  fireEvent.click(screen.getByText('Course engagement'));
  fireEvent.click(screen.getByText('Monthly snapshots'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh snapshots' }));
  expect(await screen.findByRole('rowheader', { name: 'December group' })).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'View details for' }), { target: { value: '2026-11' } });
  expect(screen.getByRole('rowheader', { name: 'November group' })).toBeInTheDocument();
  expect(screen.getByText(/Measurement.*1 of 1 demonstrated/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Include withdrawn learners' }));
  expect(await screen.findByText('Withdrawn', { selector: 'span' })).toBeInTheDocument();
  expect(screen.getByText('83%')).toBeInTheDocument();
});
