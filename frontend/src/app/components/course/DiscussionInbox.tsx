import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../utils/api';
import { Button } from '../ui/button';

type Item = {
  comment_id: string; kind: 'reply' | 'mention'; created_at: string; read_at: string | null;
  author_name: string; course_id: string; lesson_id: string; lesson_title: string; staff_only: boolean;
};
const path = '/courses/my/discussion-inbox';

export function DiscussionInbox() {
  const [inbox, setInbox] = useState<{ items: Item[]; unread: number }>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    api.get<{ items: Item[]; unread: number }>(path)
      .then((data) => { if (active) setInbox(data); })
      .catch(() => { if (active) setError('Unable to load discussion notifications.'); });
    return () => { active = false; };
  }, [revision]);

  async function markRead(commentId: string | null) {
    setSaving(true);
    setError('');
    try {
      await api.patch(`${path}/read`, { comment_id: commentId });
      setInbox((current) => current && {
        unread: commentId ? Math.max(0, current.unread - Number(current.items.some((item) => item.comment_id === commentId && !item.read_at))) : 0,
        items: current.items.map((item) => !commentId || item.comment_id === commentId
          ? { ...item, read_at: item.read_at ?? new Date().toISOString() } : item),
      });
    } catch {
      setError('Unable to update the inbox.');
    } finally {
      setSaving(false);
    }
  }

  return <details className="mb-8 rounded-lg border p-4">
    <summary className="cursor-pointer font-semibold">Discussion inbox{inbox?.unread ? ` · ${inbox.unread} unread` : ''}</summary>
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={saving} onClick={() => { setError(''); setRevision((value) => value + 1); }}>Refresh inbox</Button>
        {!!inbox?.unread && <Button size="sm" variant="outline" disabled={saving} onClick={() => void markRead(null)}>Mark all read</Button>}
      </div>
      {error && <p role="alert" className="text-sm">{error}</p>}
      {!inbox && !error && <p role="status" className="text-sm">Loading inbox…</p>}
      {inbox && !inbox.items.length && <p className="text-sm">No replies or mentions yet.</p>}
      <ul className="divide-y">{inbox?.items.map((item) => {
        const fragment = `#discussion-${item.comment_id}`;
        const destination = item.staff_only
          ? `/admin/courses/${item.course_id}/builder?lesson=${item.lesson_id}&view=discussion${fragment}`
          : `/courses/${item.course_id}/learn/${item.lesson_id}${fragment}`;
        return <li key={item.comment_id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <div>
            <Link className="font-medium text-primary underline" to={destination}>
              {item.author_name} {item.kind === 'reply' ? 'replied to you' : 'mentioned you'} in {item.lesson_title}
            </Link>
            <p className="text-black/60">{new Date(item.created_at).toLocaleString()}{!item.read_at && ' · Unread'}</p>
          </div>
          {!item.read_at && <Button size="sm" variant="outline" disabled={saving} onClick={() => void markRead(item.comment_id)}>Mark read</Button>}
        </li>;
      })}</ul>
    </div>
  </details>;
}
