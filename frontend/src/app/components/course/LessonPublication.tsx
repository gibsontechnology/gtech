import { useState } from 'react';
import { useAuthStore } from '../../store/authStore';
import { api } from '../../utils/api';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

type Version = { id: string; status: 'in_review' | 'published' | 'archived' | 'rejected'; created_at: string; review_note?: string };
type Snapshot = { title: string; content?: string; video_url?: string; content_blocks: Array<{
  id: string; block_type: string; content?: string; video_url?: string; image_url?: string; image_alt?: string;
}> };

export function LessonPublication({ lessonId }: { lessonId: string }) {
  const path = `/courses/lessons/${lessonId}/versions`;
  const canPublish = useAuthStore(state => Boolean(state.user?.is_admin || state.user?.permissions.includes('manage_courses')));
  const [versions, setVersions] = useState<Version[]>();
  const [preview, setPreview] = useState<{ id: string; snapshot: Snapshot }>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function refresh() { setVersions(await api.get<Version[]>(path)); }

  async function run(action: () => Promise<void>) {
    setError('');
    setMessage('');
    setBusy(true);
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to load lesson versions.'); }
    finally { setBusy(false); }
  }

  async function decide(id: string, decision: 'published' | 'rejected') {
    await run(async () => {
      await api.patch(`${path}/${id}`, { decision, note });
      setPreview(undefined);
      setNote('');
      await refresh();
      setMessage(decision === 'published' ? 'Version published.' : 'Version returned to the author.');
    });
  }

  return <details className="my-4 space-y-2 rounded border bg-white p-4 text-sm" onToggle={event => {
    if (event.currentTarget.open && !versions) void run(refresh);
  }}>
    <summary className="cursor-pointer font-semibold">Lesson versions and review</summary>
    <p>The first submission captures the current lesson as the baseline. Later edits stay in the draft until a reviewer publishes a version.</p>
    <Button size="sm" variant="outline" disabled={busy || versions?.some(row => row.status === 'in_review')}
      onClick={() => void run(async () => { await api.post(path, {}); await refresh(); setMessage('Version submitted for review.'); })}>
      Submit draft for review
    </Button>
    {versions?.map(row => <div key={row.id} className="space-y-2 border-t pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <span>{new Date(row.created_at).toLocaleString()} · {row.status.replace('_', ' ')}</span>
        {row.review_note && <span>{row.review_note}</span>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
          if (preview?.id === row.id) { setPreview(undefined); return; }
          setPreview(await api.get<{ id: string; snapshot: Snapshot }>(`${path}/${row.id}`));
          setNote('');
        })}>{preview?.id === row.id ? 'Close preview' : 'Preview version'}</Button>
      </div>
      {preview?.id === row.id && <div className="space-y-2 rounded bg-gray-50 p-3">
        <h4 className="font-semibold">{preview.snapshot.title}</h4>
        {preview.snapshot.content && <div className="prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(preview.snapshot.content) }} />}
        {preview.snapshot.video_url && <p className="break-all">Video: {preview.snapshot.video_url}</p>}
        {preview.snapshot.content_blocks.map(block => <div className="space-y-1" key={block.id}>
          <span className="capitalize">{block.block_type}</span>
          {block.content && (block.block_type === 'code' ? <pre className="overflow-x-auto">{block.content}</pre>
            : <div className="prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(block.content) }} />)}
          {(block.video_url || block.image_url) && <p className="break-all">{block.image_alt} {block.video_url ?? block.image_url}</p>}
        </div>)}
        {canPublish && ['in_review','archived'].includes(row.status) && <div className="flex flex-wrap items-end gap-2">
          <label>Review note<Input value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
          <Button size="sm" disabled={busy} onClick={() => void decide(row.id, 'published')}>
            {row.status === 'archived' ? 'Republish this version' : 'Publish version'}
          </Button>
          {row.status === 'in_review' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(row.id, 'rejected')}>Return to author</Button>}
        </div>}
      </div>}
    </div>)}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </details>;
}
