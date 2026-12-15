import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button } from '../../components/ui/button';
import { useAuthStore } from '../../store/authStore';
import { api } from '../../utils/api';

type PathSummary = { id: string; title: string; description: string; step_count: number };
type StepStatus = 'ready' | 'in_progress' | 'completed' | 'locked' | 'unavailable';
type LearnerPath = Omit<PathSummary, 'step_count'> & {
  joined_at: string | null;
  published: boolean;
  revision: number;
  completed: number;
  next_step: number;
  steps: { course_id: string | null; title: string; requires_previous: boolean; status: StepStatus }[];
};
const statusText: Record<StepStatus, string> = {
  ready: 'Ready', in_progress: 'In progress', completed: 'Completed',
  locked: 'Complete the previous course first', unavailable: 'Unavailable',
};
const base = '/courses/paths';

export function LearningPaths() {
  const signedIn = useAuthStore((state) => Boolean(state.accessToken));
  const [paths, setPaths] = useState<PathSummary[]>();
  const [joined, setJoined] = useState<LearnerPath[]>([]);
  const [error, setError] = useState('');
  const [mineError, setMineError] = useState('');
  useEffect(() => {
    let active = true;
    api.get<PathSummary[]>(base).then((data) => { if (active) setPaths(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    setJoined([]);
    setMineError('');
    if (signedIn) api.get<LearnerPath[]>(`${base}/mine`).then((data) => { if (active) setJoined(data); })
      .catch((err) => { if (active) setMineError(err.message); });
    return () => { active = false; };
  }, [signedIn]);

  return <main className="mx-auto min-h-[60vh] max-w-5xl space-y-6 px-4 pb-16 pt-24">
    <Link to="/courses" className="text-sm underline">Course catalog</Link>
    <h1 className="text-3xl font-semibold">Learning paths</h1>
    {mineError && <p role="alert" className="text-sm text-destructive">{mineError}</p>}
    {signedIn && joined.length > 0 && <section className="space-y-3">
      <h2 className="text-xl font-semibold">My paths</h2>
      <ul className="grid gap-3 sm:grid-cols-2">{joined.map((path) => <li key={path.id} className="rounded-lg border p-4">
        <Link className="font-medium underline" to={`${base}/${path.id}`}>{path.title}</Link>
        <p className="mt-1 text-sm">{path.completed} of {path.steps.length} courses completed{!path.published && ' · Paused'}</p>
      </li>)}</ul>
    </section>}
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Browse paths</h2>
      {error ? <p role="alert">{error}</p> : !paths ? <p role="status">Loading paths…</p> : !paths.length ? <p>No learning paths are published yet.</p> :
        <ul className="grid gap-3 sm:grid-cols-2">{paths.map((path) => <li key={path.id} className="space-y-2 rounded-lg border p-4">
          <Link className="font-medium underline" to={`${base}/${path.id}`}>{path.title}</Link>
          {path.description && <p className="whitespace-pre-wrap break-words text-sm">{path.description}</p>}
          <p className="text-sm text-black/60">{path.step_count} courses</p>
        </li>)}</ul>}
    </section>
  </main>;
}

export function LearningPathDetail() {
  const { pathId } = useParams();
  return <PathDetail key={pathId} pathId={pathId!} />;
}

function PathDetail({ pathId }: { pathId: string }) {
  const navigate = useNavigate();
  const [path, setPath] = useState<LearnerPath>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const endpoint = `${base}/${pathId}`;
  useEffect(() => {
    let active = true;
    api.get<LearnerPath>(endpoint).then((data) => { if (active) setPath(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [endpoint]);

  async function act(step?: number) {
    setBusy(true);
    setError('');
    try {
      if (step === undefined) {
        setPath(await api.post<LearnerPath>(`${endpoint}/join`, {}));
      } else if (path) {
        const course = await api.get<{ course_id: string; enrolled: boolean }>(`${endpoint}/steps/${step}?revision=${path.revision}`);
        navigate(course.enrolled ? `/courses/${course.course_id}/learn` : `/courses/${course.course_id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open the learning path.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto min-h-[60vh] max-w-3xl space-y-4 px-4 pb-16 pt-24">
    <Link to={base} className="text-sm underline">All learning paths</Link>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!path && !error && <p role="status">Loading path…</p>}
    {path && <>
      <h1 className="text-3xl font-semibold">{path.title}</h1>
      {path.description && <p className="whitespace-pre-wrap break-words">{path.description}</p>}
      <p>{path.completed} of {path.steps.length} courses completed</p>
      {!path.published && <p>This path is paused.</p>}
      {path.published && !path.joined_at && <Button disabled={busy} onClick={() => void act()}>Join path</Button>}
      {path.published && path.joined_at && path.next_step >= 0 &&
        <Button disabled={busy} onClick={() => void act(path.next_step)}>Continue path</Button>}
      <ol className="divide-y rounded-lg border">{path.steps.map((step, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="font-medium">{index + 1}. {step.title}</p>
          <p className="text-sm text-black/60">{statusText[step.status]}</p>
        </div>
        {path.joined_at && path.published && step.course_id && step.status !== 'locked' && step.status !== 'unavailable' &&
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(index)}>
            {step.status === 'ready' ? 'View course' : step.status === 'completed' ? 'Review course' : 'Resume course'}
          </Button>}
      </li>)}</ol>
    </>}
  </main>;
}
