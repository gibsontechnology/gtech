import { useEffect, useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { AssignmentAttachments, type AssignmentSubmission, type RubricCriterion } from './AssignmentAttachments';
import { AssignmentSources } from './AssignmentSources';

type LearnerSubmission = AssignmentSubmission & { learner_name: string };
type AssignmentReviewProps = { assessmentId: string; initialRubric?: RubricCriterion[] };

export function AssignmentReview(props: AssignmentReviewProps) {
  const [opened, setOpened] = useState(false);
  return <details onToggle={(event) => {
    if (event.currentTarget.open) setOpened(true);
  }}>
    <summary className="mb-3 cursor-pointer text-sm font-medium">Rubric and submissions</summary>
    {opened && <ReviewContent {...props} />}
  </details>;
}

function ReviewContent({ assessmentId, initialRubric }: AssignmentReviewProps) {
  const [rubric, setRubric] = useState<RubricCriterion[]>(initialRubric ?? []);
  const [submissions, setSubmissions] = useState<LearnerSubmission[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setError('');
    try {
      setSubmissions(await api.get<LearnerSubmission[]>(`/courses/assessments/${assessmentId}/submissions`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load submissions.');
    }
  }

  useEffect(() => { void load(); }, [assessmentId]);

  function changeCriterion(index: number, patch: Partial<RubricCriterion>) {
    setNotice('');
    setRubric((current) => current.map((item, i) => i === index ? { ...item, ...patch } : item));
  }

  async function saveRubric() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await api.patch<{ rubric: RubricCriterion[] }>(`/courses/assessments/${assessmentId}/rubric`, { rubric });
      setRubric(saved.rubric);
      setNotice('Rubric saved for future submissions.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the rubric.');
    } finally {
      setBusy(false);
    }
  }

  const invalidRubric = rubric.some((item) => !item.title.trim() ||
    !Number.isInteger(item.max_points) || item.max_points < 1 || item.max_points > 1000);
  return <div className="space-y-5 border-t pt-4">
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void saveRubric(); }}>
      <h4 className="font-semibold">Grading rubric</h4>
      <p className="text-sm text-black/60">Rubric changes apply to future submissions. Each submission retains its original rubric.</p>
      <fieldset disabled={busy} className="space-y-3">
        {rubric.map((criterion, index) => <div className="space-y-2 rounded border p-3" key={index}>
          <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
            <label className="text-sm">Criterion <Input value={criterion.title} maxLength={120} onChange={(event) => changeCriterion(index, { title: event.target.value })} /></label>
            <label className="text-sm">Maximum points <Input type="number" min={1} max={1000} value={criterion.max_points || ''} onChange={(event) => changeCriterion(index, { max_points: Number(event.target.value) })} /></label>
          </div>
          <label className="block text-sm">Description <Textarea rows={2} maxLength={1000} value={criterion.description} onChange={(event) => changeCriterion(index, { description: event.target.value })} /></label>
          <Button size="sm" variant="outline" type="button" onClick={() => setRubric((current) => current.filter((_, i) => i !== index))}>Remove criterion</Button>
        </div>)}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" type="button" variant="outline" disabled={rubric.length >= 12} onClick={() => setRubric((current) => [...current, { title: '', description: '', max_points: 10 }])}>Add criterion</Button>
          <Button size="sm" type="submit" disabled={invalidRubric}>Save rubric</Button>
        </div>
      </fieldset>
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <AssignmentSources assessmentId={assessmentId} />
    <div className="flex flex-wrap justify-between gap-2">
      <h4 className="font-semibold">Learner submissions</h4>
      <Button variant="outline" size="sm" onClick={() => void load()}>Refresh submissions</Button>
    </div>
    {submissions.map((submission) => <SubmissionGrade key={`${submission.id}:${submission.revision}:${submission.status}`} submission={submission} onSaved={load} />)}
    {!submissions.length && !error && <p className="text-sm text-black/60">No submissions yet.</p>}
  </div>;
}

function SubmissionGrade({ submission, onSaved }: { submission: LearnerSubmission; onSaved: () => Promise<void> }) {
  const rubric = submission.rubric ?? [];
  const [points, setPoints] = useState(() => rubric.map((_, index) => String(submission.criterion_scores?.[index] ?? '')));
  const [percent, setPercent] = useState(String(submission.score_percent ?? ''));
  const [feedback, setFeedback] = useState(submission.feedback ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<Array<Omit<AssignmentSubmission, 'id' | 'status'>>>();
  const [similarity, setSimilarity] = useState<{
    comparable: boolean; compared: number; truncated: boolean;
    matches: Array<{ id: string; revision: number; learner_name: string; percent: number }>;
    sources_compared: number; source_matches: Array<{ id: string; title: string; source_url: string | null; percent: number }>;
  }>();
  const [checking, setChecking] = useState(false);
  const basePath = `/courses/assignment-submissions/${submission.id}`;

  async function checkSimilarity() {
    setChecking(true);
    setError('');
    try { setSimilarity(await api.get(`${basePath}/similarity?revision=${submission.revision}`)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to check similarity.'); }
    finally { setChecking(false); }
  }

  async function loadHistory() {
    setError('');
    try {
      const revisions = await api.get<Array<Omit<AssignmentSubmission, 'id' | 'status'>>>(`${basePath}/revisions`);
      setHistory(revisions.filter((item) => item.revision !== submission.revision));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load previous revisions.');
    }
  }

  async function grade() {
    setSaving(true);
    setError('');
    try {
      await api.patch(`${basePath}/grade`, {
        revision: submission.revision, feedback,
        ...(rubric.length ? { criterion_scores: points.map(Number) } : { score_percent: Number(percent) }),
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save grade.');
    } finally {
      setSaving(false);
    }
  }

  const complete = rubric.length ? points.every((point) => point !== '') : percent !== '';
  return <article className="space-y-3 rounded-lg border p-4">
    <div>
      <h5 className="font-semibold">{submission.learner_name}</h5>
      <p className="text-sm text-black/60">Revision {submission.revision} · {submission.status} {submission.score_percent != null && `· ${Number(submission.score_percent.toFixed(2))}%`}</p>
    </div>
    {submission.submission_text && <p className="whitespace-pre-wrap break-words text-sm">{submission.submission_text}</p>}
    <AssignmentAttachments files={submission.attachments ?? []} submissionId={submission.id} />
    <Button type="button" variant="outline" size="sm" disabled={checking} onClick={checkSimilarity}>Check text similarity</Button>
    {similarity && <div className="space-y-1 rounded border p-3 text-sm" role="status">
      {similarity.comparable ? <>
        <p>Compared with {similarity.compared} other responses to this assessment{similarity.truncated ? ' among the 200 most recent' : ''}.</p>
        <p>Compared with {similarity.sources_compared} instructor reference sources.</p>
        <p>Shared wording can come from citations or the assignment prompt. Review matches before grading.</p>
        {similarity.matches.length > 0 ? <ul className="list-inside list-disc">
          {similarity.matches.map(match => <li key={match.id}>{match.learner_name}, revision {match.revision}: {match.percent}% shared wording</li>)}
        </ul> : <p>No matches reached 30%.</p>}
        {!!similarity.source_matches.length && <ul className="list-inside list-disc">
          {similarity.source_matches.map(source => <li key={source.id}>
            {source.source_url ? <a className="underline" href={source.source_url} target="_blank" rel="noreferrer">{source.title}</a> : source.title}
            {' '}{source.percent}% shared wording
          </li>)}
        </ul>}
      </> : <p>Similarity review needs at least 25 words of written or extractable attachment text.</p>}
    </div>}
    {submission.status === 'passed' ? <>
      {rubric.length > 0 && <ul className="text-sm">{rubric.map((criterion, index) => <li key={index}>{criterion.title}: {submission.criterion_scores?.[index]} / {criterion.max_points}</li>)}</ul>}
      {submission.feedback && <p className="whitespace-pre-wrap text-sm">{submission.feedback}</p>}
    </> : <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void grade(); }}>
      <fieldset disabled={saving} className="space-y-2">
        {rubric.length ? rubric.map((criterion, index) => <label key={index} className="block text-sm">
          {criterion.title} (out of {criterion.max_points})
          <Input type="number" min={0} max={criterion.max_points} step="any" required value={points[index]} onChange={(event) => {
            const value = event.target.value;
            setPoints((current) => current.map((point, i) => i === index ? value : point));
          }} />
        </label>) : <label className="block text-sm">Grade (%) <Input type="number" min={0} max={100} step="any" required value={percent} onChange={(event) => setPercent(event.target.value)} /></label>}
        <label className="block text-sm">Feedback <Textarea rows={2} maxLength={10000} value={feedback} onChange={(event) => setFeedback(event.target.value)} /></label>
        <Button type="submit" size="sm" disabled={!complete}>{saving ? 'Saving…' : 'Save grade'}</Button>
      </fieldset>
    </form>}
    {submission.revision > 1 && <Button type="button" variant="outline" size="sm" onClick={() => history ? setHistory(undefined) : void loadHistory()}>
      {history ? 'Hide previous revisions' : 'Show previous revisions'}
    </Button>}
    {history?.map((revision) => <div key={revision.revision} className="space-y-2 rounded border p-3 text-sm">
      <p className="font-medium">Revision {revision.revision} · {new Date(revision.submitted_at).toLocaleDateString()}</p>
      {revision.submission_text && <p className="whitespace-pre-wrap break-words">{revision.submission_text}</p>}
      {revision.score_percent != null && <p>Grade: {Number(revision.score_percent.toFixed(2))}%</p>}
      {revision.feedback && <p className="whitespace-pre-wrap">{revision.feedback}</p>}
      <AssignmentAttachments files={revision.attachments} submissionId={submission.id} />
    </div>)}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </article>;
}
