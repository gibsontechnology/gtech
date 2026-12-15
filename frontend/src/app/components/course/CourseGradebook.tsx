import { useEffect, useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { CourseCompetencies, CompetencyResults, type CompetencyProgress, type CompetencySettings } from './CourseCompetencies';

const categories = ['quiz', 'assignment', 'project'] as const;
type Category = typeof categories[number];
const categoryNames: Record<Category, string> = { quiz: 'Quizzes', assignment: 'Assignments', project: 'Projects' };
const gradeStatus = {
  passed: 'Passed', failed: 'Needs improvement', awaiting_grade: 'Awaiting grading',
  missing: 'Missing', locked: 'Not yet available',
};
type Status = keyof typeof gradeStatus;
type Settings = { weights: Record<Category, number>; mastery_threshold: number; revision: number };
type Cell = { assessment_id: string; status: Status; score_percent: number | null };
const followUpLabels = { no_recorded_activity: 'No recorded activity for 14+ days', practice_needed: 'Practice may help' };
type Learner = {
  id: string;
  full_name: string | null;
  email: string;
  status: 'active' | 'completed' | 'dropped';
  cells: Cell[];
  statuses: Record<Status, number>;
  category_scores: Record<Category, number | null>;
  required_outstanding: number;
  weighted_score: number | null;
  mastered: boolean;
  competency_progress?: CompetencyProgress[];
  follow_up?: (keyof typeof followUpLabels)[];
  last_activity?: string;
};
type Gradebook = {
  settings: Settings;
  competency?: CompetencySettings;
  assessments: { id: string; title: string; lesson_title: string; section_title: string; category: Category; required: boolean }[];
  learners: Learner[];
  page: number;
  page_size: number;
  total: number;
};

const displayPercent = (value: number | null) => value === null
  ? '—' : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;

export function CourseGradebook({ courseId, open, onOpenChange }: {
  courseId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-6xl">
      <DialogHeader>
        <DialogTitle>Course gradebook</DialogTitle>
        <DialogDescription>Review learner results and configure course mastery.</DialogDescription>
      </DialogHeader>
      {open && <GradebookPanel key={courseId} courseId={courseId} />}
    </DialogContent>
  </Dialog>;
}

function GradebookPanel({ courseId }: { courseId: string }) {
  const [book, setBook] = useState<Gradebook>();
  const [query, setQuery] = useState({ page: 1, search: '', refresh: 0, includeWithdrawn: false });
  const [searchInput, setSearchInput] = useState('');
  const [learnerId, setLearnerId] = useState<string>();
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const path = `/courses/admin/${courseId}/gradebook`;
  const selected = book?.learners.find((learner) => learner.id === learnerId);
  const maxPage = book ? Math.max(1, Math.ceil(book.total / book.page_size)) : 1;

  useEffect(() => {
    let active = true;
    setFetching(true);
    setError('');
    const params = new URLSearchParams({ page: String(query.page), search: query.search });
    if (query.includeWithdrawn) params.set('include_withdrawn', 'true');
    api.get<Gradebook>(`${path}?${params}`)
      .then((data) => { if (active) setBook(data); })
      .catch((failure) => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to load the gradebook.'); })
      .finally(() => { if (active) setFetching(false); });
    return () => { active = false; };
  }, [path, query]);

  function refresh() {
    setQuery((current) => ({ ...current, refresh: current.refresh + 1 }));
  }

  return <div className="space-y-5">
    <EngagementSummary path={path} />
    {book && <GradebookSettings key={book.settings.revision} path={path} settings={book.settings} onSaved={refresh} />}
    {book?.competency && <CourseCompetencies key={book.competency.revision} settings={book.competency}
      assessments={book.assessments} path={path} onSaved={refresh} />}
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault();
      setLearnerId(undefined);
      setQuery((current) => ({ ...current, page: 1, search: searchInput.trim() }));
    }}>
      <label className="flex-1 text-sm">Find learner
        <Input value={searchInput} maxLength={100} placeholder="Name or email" onChange={(event) => setSearchInput(event.target.value)} />
      </label>
      <Button type="submit" disabled={fetching}>Search</Button>
      <Button type="button" variant="outline" disabled={fetching} onClick={refresh}>Refresh</Button>
      <label className="flex min-h-9 items-center gap-2 text-sm">
        <input type="checkbox" checked={query.includeWithdrawn} onChange={(event) => {
          const includeWithdrawn = event.target.checked;
          setLearnerId(undefined);
          setQuery((current) => ({ ...current, page: 1, includeWithdrawn }));
        }} />
        Include withdrawn learners
      </label>
    </form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {fetching && <p role="status" className="text-sm text-black/60">Loading grades…</p>}
    {book && <>
      {!book.assessments.length && <p className="text-sm text-black/60">Add assessments to this course to populate grades.</p>}
      {book.learners.length ? <div className="overflow-x-auto rounded border">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Course grading summary by learner</caption>
          <thead className="border-b bg-gray-50"><tr>
            {['Learner', 'Weighted grade', 'Mastery', 'Required outstanding', 'Missing', 'Awaiting grading', 'Follow-up', 'Details'].map((header) => (
              <th key={header} scope="col" className="whitespace-nowrap px-3 py-2">{header}</th>
            ))}
          </tr></thead>
          <tbody>
            {book.learners.map((learner) => <tr key={learner.id} className="border-b last:border-0">
              <th scope="row" className="px-3 py-2 font-medium">
                {learner.full_name || learner.email}
                {learner.status === 'dropped' && <span className="ml-2 text-xs font-normal text-black/60">Withdrawn</span>}
                {learner.full_name && <span className="block max-w-52 break-all text-xs font-normal text-black/60">{learner.email}</span>}
              </th>
              <td className="px-3 py-2">{displayPercent(learner.weighted_score)}</td>
              <td className="whitespace-nowrap px-3 py-2">{learner.mastered ? 'Mastered' : 'Not yet mastered'}</td>
              <td className="px-3 py-2">{learner.required_outstanding}</td>
              <td className="px-3 py-2">{learner.statuses.missing}</td>
              <td className="px-3 py-2">{learner.statuses.awaiting_grade}</td>
              <td className="min-w-36 px-3 py-2 text-xs">
                {learner.follow_up?.length ? <ul className="space-y-1">
                  {learner.follow_up.map((flag) => <li key={flag}>{followUpLabels[flag]}</li>)}
                </ul> : '—'}
              </td>
              <td className="px-3 py-2">
                <Button variant="outline" size="sm" aria-expanded={learner.id === learnerId}
                  aria-label={`Results for ${learner.full_name || learner.email}`}
                  onClick={() => setLearnerId((current) => current === learner.id ? undefined : learner.id)}>
                  {learner.id === learnerId ? 'Hide results' : 'View results'}
                </Button>
              </td>
            </tr>)}
          </tbody>
        </table>
      </div> : <p className="text-sm text-black/60">No learners match this view.</p>}
      <nav aria-label="Gradebook pages" className="flex flex-wrap items-center gap-2 text-sm">
        <Button type="button" variant="outline" size="sm" disabled={fetching || query.page === 1}
          onClick={() => setQuery((current) => ({ ...current, page: Math.max(1, current.page - 1) }))}>Previous</Button>
        <span>Page {book.page} of {maxPage} · {book.total} learners</span>
        <Button type="button" variant="outline" size="sm" disabled={fetching || query.page >= maxPage}
          onClick={() => setQuery((current) => ({ ...current, page: current.page + 1 }))}>Next</Button>
      </nav>
      {selected && <LearnerResults learner={selected} assessments={book.assessments} competency={book.competency} />}
    </>}
  </div>;
}

type Outcomes = {
  total: number; active: number; completed: number; inactive: number; dropped: number;
  average_progress: number | null; dropout_rate: number | null;
};
type EngagementReport = Outcomes & {
  cohorts: (Outcomes & { id: string; title: string })[];
  months: (Outcomes & { month: string })[];
  competencies: { id: string; title: string; eligible: number; demonstrated: number; needs_mapping: boolean }[];
};
type Snapshot = { month: string; captured_at: string; report: Omit<EngagementReport, 'months'> };

function EngagementSummary({ path }: { path: string }) {
  const [summary, setSummary] = useState<EngagementReport>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true);
    setError('');
    try { setSummary(await api.get<EngagementReport>(`${path}/engagement`)); }
    catch { setError('Unable to load course engagement.'); }
    finally { setLoading(false); }
  }
  return <details className="rounded border p-3" onToggle={(event) => {
    if (event.currentTarget.open && !summary && !loading && !error) void load();
  }}>
    <summary className="cursor-pointer text-sm font-semibold">Course engagement</summary>
    <div className="mt-3 space-y-2 text-sm">
      {loading && <p role="status">Loading course engagement…</p>}
      {error && <p role="alert">{error}</p>}
      {summary && <><dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          ['Enrollments', summary.total], ['Active', summary.active], ['Completed', summary.completed],
          ['Active with no recorded activity for 14+ days', summary.inactive], ['Average progress', displayPercent(summary.average_progress)],
          ['Recorded dropouts', `${summary.dropped} (${displayPercent(summary.dropout_rate)})`],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="font-semibold">{value}</dd></div>)}
      </dl>
      <p className="text-black/60">Dropout rate is the share of enrollments recorded as dropped. Inactive learners are counted as active.</p>
      <section className="space-y-2">
        <h4 className="font-semibold">Cohort outcomes</h4>
        {summary.cohorts.length ? <OutcomeTable label="Cohort" rows={summary.cohorts.map((cohort) => ({ ...cohort, key: cohort.id, label: cohort.title }))} />
          : <p>No cohorts have been created for this course.</p>}
        {summary.cohorts.length > 0 && <p className="text-black/60">Uses current cohort membership. Learners can belong to more than one cohort.</p>}
      </section>
      <section className="space-y-2">
        <h4 className="font-semibold">Last 12 enrollment months</h4>
        <p className="text-black/60">Current outcomes grouped by enrollment month (UTC). Recent groups have had less time to finish.</p>
        <OutcomeTable label="Enrolled in" rows={summary.months.map((month) => ({ ...month, key: month.month, label: month.month }))} />
      </section>
      <section className="space-y-2">
        <h4 className="font-semibold">Competency mastery</h4>
        {summary.competencies.length ? <ul className="divide-y rounded border">{summary.competencies.map((skill) => <li key={skill.id} className="flex flex-wrap justify-between gap-2 p-2">
          <span>{skill.title}</span>
          <span>{skill.needs_mapping ? 'Assessment mapping needs attention'
            : `${skill.demonstrated} of ${skill.eligible} demonstrated${skill.eligible ? ` (${displayPercent(skill.demonstrated * 100 / skill.eligible)})` : ''}`}</span>
        </li>)}</ul> : <p>Define course competencies to see their mastery rates.</p>}
        <p className="text-black/60">Includes active and completed learners. Demonstration requires passing every mapped assessment.</p>
      </section></>}
      <Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}>Refresh engagement</Button>
    </div>
    <EngagementHistory path={path} />
  </details>;
}

function EngagementHistory({ path }: { path: string }) {
  const [snapshots, setSnapshots] = useState<Snapshot[]>();
  const [selectedMonth, setSelectedMonth] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const snapshot = snapshots?.find((item) => item.month === selectedMonth);

  async function load() {
    setLoading(true);
    setError(false);
    try {
      const rows = await api.get<Snapshot[]>(`${path}/engagement/history`);
      setSnapshots(rows);
      setSelectedMonth((current) => rows.some((row) => row.month === current) ? current : rows[0]?.month ?? '');
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return <details className="mt-3 rounded border p-3" onToggle={(event) => {
    if (event.currentTarget.open && !snapshots && !loading && !error) void load();
  }}>
    <summary className="cursor-pointer text-sm font-semibold">Monthly snapshots</summary>
    <div className="mt-3 space-y-3 text-sm">
      <p className="text-black/60">Snapshots show the data as it stood on the capture date. Months without a capture are omitted.</p>
      {loading && <p role="status">Loading snapshots…</p>}
      {error && <p role="alert">Unable to load snapshots.</p>}
      {snapshots?.length === 0 && <p>No snapshots have been captured for this course yet.</p>}
      {!!snapshots?.length && <>
        <OutcomeTable label="Snapshot month" rows={snapshots.map(({ month, report }) => ({ ...report, key: month, label: month }))} />
        <label className="block">View details for
          <select className="ml-2 rounded border p-1" value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value)}>
            {snapshots.map(({ month }) => <option key={month} value={month}>{month}</option>)}
          </select>
        </label>
      </>}
      {snapshot && <>
        <p>Captured {new Date(snapshot.captured_at).toLocaleString()}</p>
        <h4 className="font-semibold">Cohorts at capture</h4>
        {snapshot.report.cohorts.length > 0
          ? <OutcomeTable label="Cohort" rows={snapshot.report.cohorts.map((cohort) => ({ ...cohort, key: cohort.id, label: cohort.title }))} />
          : <p>No cohorts were recorded at capture.</p>}
        <h4 className="font-semibold">Competencies at capture</h4>
        <ul>{snapshot.report.competencies.map((skill) => <li key={skill.id}>
          {skill.title} · {skill.needs_mapping ? 'Mapping needed' : `${skill.demonstrated} of ${skill.eligible} demonstrated`}
        </li>)}</ul>
        {!snapshot.report.competencies.length && <p>No competencies were defined at capture.</p>}
      </>}
      <Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}>Refresh snapshots</Button>
    </div>
  </details>;
}

function OutcomeTable({ label, rows }: { label: string; rows: (Outcomes & { key: string; label: string })[] }) {
  return <div className="overflow-x-auto rounded border"><table className="w-full text-left">
    <thead className="bg-gray-50"><tr>{[label, 'Enrolled', 'Active', 'Completed', 'Inactive¹', 'Dropped', 'Dropout rate'].map((column) =>
      <th key={column} scope="col" className="whitespace-nowrap p-2">{column}</th>)}</tr></thead>
    <tbody className="divide-y">{rows.map((row) => <tr key={row.key}>
      <th scope="row" className="p-2 font-medium">{row.label}</th>
      {[row.total, row.active, row.completed, row.inactive, row.dropped, displayPercent(row.dropout_rate)].map((value, index) =>
        <td className="p-2" key={index}>{value}</td>)}
    </tr>)}</tbody>
  </table><p className="p-2 text-xs text-black/60">¹ Active with no recorded activity for 14 or more days.</p></div>;
}

function LearnerResults({ learner, assessments, competency }: {
  learner: Learner; assessments: Gradebook['assessments']; competency?: CompetencySettings;
}) {
  const results = new Map(learner.cells.map((cell) => [cell.assessment_id, cell]));
  return <section className="space-y-3 rounded border p-4">
    <h3 className="font-semibold">Results for {learner.full_name || learner.email}</h3>
    {learner.last_activity && <p className="text-sm text-black/60">
      Last recorded activity: {new Date(learner.last_activity).toLocaleDateString()}
    </p>}
    {competency && <CompetencyResults competencies={competency.competencies} progress={learner.competency_progress ?? []} />}
    <dl className="flex flex-wrap gap-4 text-sm">{categories.map((category) => <div key={category}>
      <dt className="text-black/60">{categoryNames[category]}</dt>
      <dd>{displayPercent(learner.category_scores[category])}</dd>
    </div>)}</dl>
    <ul className="divide-y border-t">{assessments.map((assessment) => {
      const result = results.get(assessment.id);
      return <li className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={assessment.id}>
        <div>
          <p className="font-medium">{assessment.title}{assessment.required && ' (required)'}</p>
          <p className="text-black/60">{assessment.section_title} · {assessment.lesson_title} · {categoryNames[assessment.category]}</p>
        </div>
        {result && <p>{gradeStatus[result.status]} {result.score_percent !== null && `· ${displayPercent(result.score_percent)}`}</p>}
      </li>;
    })}</ul>
  </section>;
}

function GradebookSettings({ path, settings, onSaved }: { path: string; settings: Settings; onSaved: () => void }) {
  const [draft, setDraft] = useState({ quiz: String(settings.weights.quiz), assignment: String(settings.weights.assignment),
    project: String(settings.weights.project), threshold: String(settings.mastery_threshold) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const totalWeight = categories.reduce((sum, category) => sum + Number(draft[category]), 0);
  const valid = totalWeight === 100 && Object.values(draft).every((value) =>
    value !== '' && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 100,
  );

  async function save() {
    if (!valid) return;
    setSaving(true);
    setError('');
    try {
      await api.patch(`${path}/settings`, {
        weights: { quiz: Number(draft.quiz), assignment: Number(draft.assignment), project: Number(draft.project) },
        mastery_threshold: Number(draft.threshold), revision: settings.revision,
      });
      setSaved(true);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save gradebook settings.');
    } finally {
      setSaving(false);
    }
  }

  return <details className="rounded border p-3">
    <summary className="cursor-pointer text-sm font-semibold">Gradebook settings</summary>
    <form className="mt-3 space-y-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <p className="text-sm text-black/60">Weights must total 100%. The weighted grade uses graded work only. Mastery also requires passing every required assessment.</p>
      <fieldset disabled={saving || saved} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {categories.map((category) => <label key={category} className="text-sm">
          {categoryNames[category]} weight (%)
          <Input type="number" min={0} max={100} step={1} required value={draft[category]}
            onChange={(event) => setDraft({ ...draft, [category]: event.target.value })} />
        </label>)}
        <label className="text-sm">Mastery threshold (%)
          <Input type="number" min={0} max={100} step={1} required value={draft.threshold}
            onChange={(event) => setDraft({ ...draft, threshold: event.target.value })} />
        </label>
      </fieldset>
      <p className="text-sm">Total category weight: {totalWeight}%</p>
      <Button size="sm" type="submit" disabled={!valid || saving || saved}>{saving ? 'Saving…' : saved ? 'Saved' : 'Save grading settings'}</Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  </details>;
}
