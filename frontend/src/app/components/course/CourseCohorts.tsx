import { useEffect, useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { EditCohortRegistration } from './CohortRegistration';

type Kind = 'announcement' | 'live_session' | 'office_hours';
type CohortPost = {
  id: string; kind: Kind; title: string; body: string; starts_at: string | null; ends_at: string | null; meeting_url: string | null;
};
type Cohort = { id: string; title: string; posts: CohortPost[] };
type ManagedCohort = Cohort & {
  members: string[]; self_registration?: boolean; registration_open?: string | null;
  registration_close?: string | null; seat_limit?: number | null;
};
type Learner = { id: string; user_name: string; user_email: string; status: string };
const labels: Record<Kind, string> = { announcement: 'Announcement', live_session: 'Live session', office_hours: 'Office hours' };
const localDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function CohortPosts({ posts, onRemove }: { posts: CohortPost[]; onRemove?: (id: string) => void }) {
  const upcoming = posts.filter((post) => post.ends_at && Date.parse(post.ends_at) > Date.now());
  const past = posts.filter((post) => post.ends_at && Date.parse(post.ends_at) <= Date.now());

  function list(title: string, entries: CohortPost[]) {
    if (!entries.length) return null;
    return <section className="space-y-2">
      <h4 className="font-semibold">{title}</h4>
      <ul className="divide-y rounded border">{entries.map((post) => <li key={post.id} className="space-y-2 p-3 text-sm">
        <p className="font-medium">{post.title}</p>
        {post.starts_at && post.ends_at && <p>{labels[post.kind]} · {localDate(post.starts_at)} to {localDate(post.ends_at)}</p>}
        {post.body && <p className="whitespace-pre-wrap break-words">{post.body}</p>}
        {post.meeting_url && <a href={post.meeting_url} target="_blank" rel="noopener noreferrer" className="block text-primary underline">Open meeting link</a>}
        {onRemove && <Button type="button" size="sm" variant="outline" onClick={() => {
          if (window.confirm(`Remove “${post.title}” from this cohort?`)) onRemove(post.id);
        }}>Remove post</Button>}
      </li>)}</ul>
    </section>;
  }

  return <div className="space-y-3">
    {!posts.length && <p className="text-sm text-black/60">No announcements or sessions yet.</p>}
    {list('Upcoming schedule', upcoming)}
    {list('Announcements', posts.filter((post) => post.kind === 'announcement'))}
    {past.length > 0 && <details><summary className="cursor-pointer text-sm">Past sessions</summary>{list('Past schedule', past)}</details>}
  </div>;
}

export function LearnerCohorts() {
  const [cohorts, setCohorts] = useState<(Cohort & { course_title: string })[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    api.get<(Cohort & { course_title: string })[]>('/courses/my/cohorts')
      .then((data) => { if (active) setCohorts(data); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  if (!error && !cohorts.length) return null;
  return <section className="mb-8 space-y-3">
    <h2 className="text-lg font-semibold">Cohort calendar and announcements</h2>
    {error && <p role="alert" className="text-sm">Unable to load cohort updates.</p>}
    {cohorts.map((cohort) => <details className="space-y-3 rounded border p-4" key={cohort.id}>
      <summary className="cursor-pointer font-medium">{cohort.course_title} · {cohort.title}</summary>
      <CohortPosts posts={cohort.posts} />
    </details>)}
  </section>;
}

export function CourseCohorts({ courseId, open, onOpenChange }: {
  courseId: string; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader><DialogTitle>Course cohorts</DialogTitle>
        <DialogDescription>Group enrolled learners and publish private updates and sessions.</DialogDescription></DialogHeader>
      {open && <CohortManager courseId={courseId} />}
    </DialogContent>
  </Dialog>;
}

function CohortManager({ courseId }: { courseId: string }) {
  const base = `/courses/admin/${courseId}`;
  const endpoint = `${base}/cohorts`;
  const [cohorts, setCohorts] = useState<ManagedCohort[]>();
  const [learners, setLearners] = useState<Learner[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState('');
  const [learnerId, setLearnerId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = cohorts?.find((cohort) => cohort.id === selectedId);

  async function load() {
    const [groups, roster] = await Promise.all([api.get<ManagedCohort[]>(endpoint), api.get<Learner[]>(`${base}/enrollments`)]);
    setCohorts(groups);
    setSelectedId((current) => groups.some((item) => item.id === current) ? current : groups[0]?.id ?? '');
    setLearners(roster);
  }

  async function apply(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update this cohort.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void apply(load); }, [endpoint]);

  function membership(id: string, include: boolean) {
    if (!selected || !id) return;
    void apply(async () => {
      await api.put(`${endpoint}/${selected.id}/members/${id}`, { include });
      setLearnerId('');
      await load();
    });
  }

  return <div className="space-y-5">
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!cohorts && <Button type="button" variant="outline" disabled={busy} onClick={() => void apply(load)}>{busy ? 'Loading…' : 'Reload cohorts'}</Button>}
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault();
      void apply(async () => {
        const saved = await api.post<ManagedCohort>(endpoint, { title: name });
        setName('');
        setCohorts((items) => [...(items ?? []), saved]);
        setSelectedId(saved.id);
      });
    }}>
      <label className="flex-1 text-sm">New cohort name<Input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <Button type="submit" disabled={busy || !name.trim()}>Create cohort</Button>
    </form>
    {cohorts && cohorts.length > 0 && <label className="block text-sm">Cohort
      <select className="mt-1 block w-full rounded border p-2" value={selectedId} disabled={busy} onChange={(event) => {
        setSelectedId(event.target.value);
        setLearnerId('');
      }}>{cohorts.map((cohort) => <option key={cohort.id} value={cohort.id}>{cohort.title}</option>)}</select>
    </label>}
    {selected && <>
      <EditCohortRegistration key={selected.id} settings={selected} path={`${endpoint}/${selected.id}/registration`} onSaved={load} />
      <section className="space-y-2">
        <h3 className="font-semibold">Members</h3>
        <ul className="space-y-1">{selected.members.map((id) => {
          const learner = learners.find((record) => record.id === id);
          return <li key={id} className="flex items-center justify-between gap-2 text-sm">
            <span>{learner?.user_name || learner?.user_email || 'Enrolled learner'}</span>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => membership(id, false)}>Remove member</Button>
          </li>;
        })}</ul>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex-1 text-sm">Add enrolled learner
            <select className="mt-1 block w-full rounded border p-2" disabled={busy} value={learnerId} onChange={(event) => setLearnerId(event.target.value)}>
              <option value="">Select a learner</option>
              {learners.filter((learner) => ['active', 'completed'].includes(learner.status) && !selected.members.includes(learner.id))
                .map((learner) => <option key={learner.id} value={learner.id}>{learner.user_name || learner.user_email}</option>)}
            </select>
          </label>
          <Button type="button" variant="outline" disabled={busy || !learnerId} onClick={() => membership(learnerId, true)}>Add member</Button>
        </div>
      </section>
      <PostForm key={selected.id} busy={busy} onPublish={(body) => apply(async () => {
        await api.post(`${endpoint}/${selected.id}/posts`, body);
        await load();
      })} />
      <CohortPosts posts={selected.posts} onRemove={busy ? undefined : (id) => void apply(async () => {
        await api.delete(`${endpoint}/${selected.id}/posts/${id}`);
        await load();
      })} />
    </>}
  </div>;
}

function PostForm({ busy, onPublish }: { busy: boolean; onPublish: (body: object) => Promise<boolean> }) {
  const [kind, setKind] = useState<Kind>('announcement');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [url, setUrl] = useState('');
  const scheduled = kind !== 'announcement';
  const valid = title.trim() && (!scheduled || (starts && ends && Date.parse(ends) > Date.parse(starts)));

  async function publish() {
    if (!valid) return;
    const saved = await onPublish({ kind, title, body, ...(scheduled ? {
      starts_at: new Date(starts).toISOString(), ends_at: new Date(ends).toISOString(), meeting_url: url.trim() || undefined,
    } : {}) });
    if (saved) { setTitle(''); setBody(''); setStarts(''); setEnds(''); setUrl(''); }
  }

  return <details className="rounded border p-3">
    <summary className="cursor-pointer font-semibold">Publish announcement or session</summary>
    <form className="mt-3 space-y-2" onSubmit={(event) => { event.preventDefault(); void publish(); }}>
      <fieldset disabled={busy} className="space-y-2">
        <label className="block text-sm">Type
          <select className="ml-2 rounded border p-1" value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
            {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="block text-sm">Title<Input required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label className="block text-sm">Details<Textarea maxLength={6000} value={body} onChange={(event) => setBody(event.target.value)} /></label>
        {scheduled && <div className="space-y-2">
          <p className="text-sm">Enter times in your local time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</p>
          <label className="block text-sm">Starts<Input required type="datetime-local" value={starts} onChange={(event) => setStarts(event.target.value)} /></label>
          <label className="block text-sm">Ends<Input required type="datetime-local" value={ends} onChange={(event) => setEnds(event.target.value)} /></label>
          <label className="block text-sm">HTTPS meeting link<Input type="url" value={url} onChange={(event) => setUrl(event.target.value)} /></label>
        </div>}
        <Button type="submit" disabled={!valid}>Publish to cohort</Button>
      </fieldset>
    </form>
  </details>;
}
