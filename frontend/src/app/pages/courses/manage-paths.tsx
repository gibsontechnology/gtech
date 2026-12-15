import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { api } from '../../utils/api';

type Course = { id: string; title: string; is_published: boolean };
type Step = { course_id: string | null; requires_previous: boolean };
type Draft = { title: string; description: string; published: boolean; steps: Step[] };
type SavedPath = Draft & { id: string; revision: number };
const emptyPath: Draft = { title: '', description: '', published: false, steps: [] };
const endpoint = '/courses/paths/manage';

export function ManageLearningPaths() {
  const [data, setData] = useState<{ courses: Course[]; paths: SavedPath[] }>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    Promise.all([api.get<Course[]>('/courses/admin/all'), api.get<SavedPath[]>(endpoint)])
      .then(([courses, paths]) => { if (active) setData({ courses, paths }); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [refresh]);

  return <main className="mx-auto min-h-[60vh] max-w-4xl space-y-4 px-4 pb-16 pt-24">
    <Link className="text-sm underline" to="/admin/courses/teaching">Teaching courses</Link>
    <h1 className="text-3xl font-semibold">Manage learning paths</h1>
    {error && <div className="space-y-2"><p role="alert">{error}</p>
      <Button variant="outline" onClick={() => setRefresh((value) => value + 1)}>Reload paths</Button></div>}
    {data ? <Editor key={refresh} courses={data.courses} initialPaths={data.paths} /> : !error && <p role="status">Loading…</p>}
  </main>;
}

function Editor({ courses, initialPaths }: { courses: Course[]; initialPaths: SavedPath[] }) {
  const [paths, setPaths] = useState(initialPaths);
  const [current, setCurrent] = useState<SavedPath>();
  const [draft, setDraft] = useState<Draft>(emptyPath);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const available = courses.filter((course) => !draft.steps.some((step) => step.course_id === course.id));
  const titles = new Map(courses.map((course) => [course.id, course]));

  function choose(id: string) {
    const selected = paths.find((path) => path.id === id);
    setCurrent(selected);
    setDraft(selected ?? emptyPath);
    setAdding('');
    setNotice('');
    setError('');
  }

  function reorder(index: number, offset: number) {
    const steps = [...draft.steps];
    const next = index + offset;
    [steps[index], steps[next]] = [steps[next], steps[index]];
    setDraft({ ...draft, steps });
  }

  async function save() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = { ...draft, steps: draft.steps.map((step, index) => ({
        ...step, requires_previous: index > 0 && step.requires_previous,
      })) };
      const saved = current
        ? await api.put<SavedPath>(`${endpoint}/${current.id}`, { ...payload, revision: current.revision })
        : await api.post<SavedPath>(endpoint, payload);
      setPaths((existing) => [saved, ...existing.filter((path) => path.id !== saved.id)]);
      setCurrent(saved);
      setDraft(saved);
      setNotice(saved.published ? 'Learning path published.' : 'Draft saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the path.');
    } finally {
      setBusy(false);
    }
  }

  return <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <fieldset disabled={busy} className="space-y-4">
      <label className="block text-sm">Learning path
        <select className="mt-1 block w-full rounded border p-2" value={current?.id ?? ''} onChange={(event) => choose(event.target.value)}>
          <option value="">New learning path</option>
          {paths.map((path) => <option key={path.id} value={path.id}>{path.title} · {path.published ? 'Published' : 'Draft'}</option>)}
        </select>
      </label>
      <label className="block text-sm">Title<Input required maxLength={160} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <label className="block text-sm">Description<Textarea maxLength={3000} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Course order</h2>
        <ol className="space-y-2">{draft.steps.map((step, index) => <li className="space-y-2 rounded border p-3" key={index}>
          <p>{index + 1}. {step.course_id ? titles.get(step.course_id)?.title ?? 'Course outside your scope' : 'Deleted course'}</p>
          {index > 0 && <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={step.requires_previous} onChange={(event) => {
              const steps = draft.steps.map((item, i) => i === index ? { ...item, requires_previous: event.target.checked } : item);
              setDraft({ ...draft, steps });
            }} /> Require completion of the previous course
          </label>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={index === 0} onClick={() => reorder(index, -1)}>Move up</Button>
            <Button type="button" variant="outline" size="sm" disabled={index === draft.steps.length - 1} onClick={() => reorder(index, 1)}>Move down</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, i) => i !== index) })}>Remove</Button>
          </div>
        </li>)}</ol>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex-1 text-sm">Choose a course
            <select className="mt-1 block w-full rounded border p-2" value={adding} onChange={(event) => setAdding(event.target.value)}>
              <option value="">Select course</option>
              {available.map((course) => <option key={course.id} value={course.id}>{course.title}{!course.is_published && ' (draft)'}</option>)}
            </select>
          </label>
          <Button type="button" variant="outline" disabled={!adding || draft.steps.length >= 30} onClick={() => {
            setDraft({ ...draft, steps: [...draft.steps, { course_id: adding, requires_previous: true }] });
            setAdding('');
          }}>Add course</Button>
        </div>
      </section>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={draft.published}
        onChange={(event) => setDraft({ ...draft, published: event.target.checked })} /> Publish for learners</label>
      <Button type="submit" disabled={!draft.title.trim() || !draft.steps.length || draft.steps.some((step) => !step.course_id)}>
        {busy ? 'Saving…' : 'Save learning path'}
      </Button>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </form>;
}
