import { useState, useEffect, useCallback, useMemo } from 'react';
import { MessageCircle, Send, Trash2 } from 'lucide-react';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import { api } from '../../utils/api';
import { useAuthStore } from '../../store/authStore';

interface LessonComment {
  id: string;
  lesson_id: string;
  user_id: string | null;
  parent_comment_id: string | null;
  author_name: string;
  content: string;
  is_instructor_reply: boolean;
  created_at: string;
  can_delete?: boolean;
  replies: LessonComment[];
}

export function LessonDiscussion({ courseId, lessonId }: { courseId: string; lessonId: string }) {
  const user = useAuthStore((s) => s.user);
  const [comments, setComments] = useState<LessonComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [newComment, setNewComment] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [mentions, setMentions] = useState<string[]>([]);
  const participants = useMemo(() => {
    const names = new Map<string, string>();
    function visit(items: LessonComment[]) {
      for (const item of items) {
        if (item.user_id && item.user_id !== user?.id) names.set(item.user_id, item.author_name);
        visit(item.replies ?? []);
      }
    }
    visit(comments);
    return [...names];
  }, [comments, user?.id]);

  const load = useCallback(async (isCurrent = () => true) => {
    setLoading(true);
    setLoadError(false);
    try {
      const rows = await api.get<LessonComment[]>(`/courses/${courseId}/lessons/${lessonId}/comments`);
      if (isCurrent()) setComments(rows);
    } catch {
      if (isCurrent()) { setComments([]); setLoadError(true); }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [courseId, lessonId]);

  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [load]);

  useEffect(() => {
    if (loading || !window.location.hash.startsWith('#discussion-')) return;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView?.({ block: 'center' });
  }, [comments, loading]);

  const post = async (content: string, parentCommentId: string | null) => {
    if (!content.trim()) return;
    setPosting(true);
    setError('');
    try {
      await api.post(`/courses/${courseId}/lessons/${lessonId}/comments`, {
        content: content.trim(),
        parent_comment_id: parentCommentId,
        mention_ids: mentions,
      });
      setNewComment('');
      setReplyTo(null);
      setReplyText('');
      setMentions([]);
      load();
    } catch (err: any) {
      setError(err.message || 'Failed to post comment.');
    } finally {
      setPosting(false);
    }
  };

  const remove = async (commentId: string) => {
    if (!window.confirm('Delete this comment and its replies?')) return;
    setError('');
    try { await api.delete(`/courses/comments/${commentId}`); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to delete the comment.'); }
  };

  function mentionPicker() {
    if (!participants.length) return null;
    return <details>
      <summary className="cursor-pointer text-sm">Mention participants{mentions.length > 0 && ` (${mentions.length})`}</summary>
      <div className="max-h-36 space-y-1 overflow-y-auto rounded border p-2">
        {participants.map(([id, name], index) => <label key={id} className="flex gap-2 text-sm">
          <input type="checkbox" checked={mentions.includes(id)} disabled={posting || (!mentions.includes(id) && mentions.length >= 5)}
            onChange={(event) => setMentions((current) => event.target.checked ? [...current, id] : current.filter((value) => value !== id))} />
          {name}{participants.filter(([, candidate]) => candidate === name).length > 1 && ` · participant ${index + 1}`}
        </label>)}
      </div>
    </details>;
  }

  function thread(comment: LessonComment, depth = 0) {
    return <div key={comment.id} id={`discussion-${comment.id}`} className="scroll-mt-28">
      <CommentRow comment={comment} currentUserId={user?.id} onDelete={remove} onReply={depth < 7 ? () => {
        setReplyTo(comment.id);
        setReplyText('');
        setMentions([]);
      } : undefined} />
      {replyTo === comment.id && <div className="ml-4 mt-3 space-y-2">
        <Textarea aria-label={`Reply to ${comment.author_name}`} placeholder={`Reply to ${comment.author_name}…`}
          value={replyText} maxLength={10000} onChange={(event) => setReplyText(event.target.value)} />
        {mentionPicker()}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => { setReplyTo(null); setReplyText(''); setMentions([]); }}>Cancel</Button>
          <Button size="sm" disabled={posting || !replyText.trim()} onClick={() => post(replyText, comment.id)}>Post reply</Button>
        </div>
      </div>}
      {comment.replies?.length > 0 && <div className={`mt-3 space-y-3 border-l pl-2 ${depth < 2 ? 'sm:ml-4 sm:pl-3' : ''}`}>
        {comment.replies.map((reply) => thread(reply, depth + 1))}
      </div>}
    </div>;
  }

  return (
    <div className="mt-10 border-t border-black/10 pt-6">
      <h2 className="text-xl font-semibold flex items-center gap-2 mb-4">
        <MessageCircle className="w-5 h-5" /> Discussion
      </h2>

      <div className="space-y-2 mb-6">
        <Textarea
          placeholder="Ask a question about this lesson…"
          value={newComment}
          aria-label="New discussion comment"
          maxLength={10000}
          onChange={(e) => setNewComment(e.target.value)}
          className="min-h-[80px]"
        />
        {!replyTo && mentionPicker()}
        <div className="flex justify-end">
          <Button size="sm" disabled={posting || loading || loadError || Boolean(replyTo) || !newComment.trim()} onClick={() => post(newComment, null)}>
            <Send className="w-3.5 h-3.5 mr-1.5" /> Post
          </Button>
        </div>
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      </div>

      {loading ? (
        <p className="text-sm text-black/40">Loading discussion…</p>
      ) : loadError ? (
        <div className="space-y-2"><p role="alert">Unable to load the discussion.</p><Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button></div>
      ) : comments.length === 0 ? (
        <p className="text-sm text-black/40">No questions yet — be the first to ask.</p>
      ) : (
        <div className="space-y-5">
          {comments.map((comment) => thread(comment))}
        </div>
      )}
    </div>
  );
}

function CommentRow({
  comment, currentUserId, onDelete, onReply,
}: {
  comment: LessonComment;
  currentUserId?: string;
  onDelete: (id: string) => void;
  onReply?: () => void;
}) {
  const canDelete = comment.can_delete ?? (currentUserId && comment.user_id === currentUserId);
  return (
    <div className="flex gap-3">
      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-semibold text-primary flex-shrink-0">
        {comment.author_name.charAt(0).toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium">{comment.author_name}</span>
          {comment.is_instructor_reply && (
            <span className="text-[10px] uppercase tracking-wide bg-primary/10 text-primary rounded px-1.5 py-0.5">Instructor</span>
          )}
          <span className="text-xs text-black/40">{new Date(comment.created_at).toLocaleDateString()}</span>
        </div>
        <p className="text-sm text-black/80 whitespace-pre-wrap mt-0.5">{comment.content}</p>
        <div className="flex items-center gap-3 mt-1">
          {onReply && (
            <button type="button" onClick={onReply} className="text-xs text-black/40 hover:text-primary">Reply</button>
          )}
          {canDelete && (
            <button type="button" onClick={() => onDelete(comment.id)} className="text-xs text-black/40 hover:text-red-600 flex items-center gap-1">
              <Trash2 className="w-3 h-3" /> Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
