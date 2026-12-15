import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ $queryRawUnsafe: vi.fn(), $executeRawUnsafe: vi.fn(), $transaction: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/course-access.js', () => ({
  managedCourseIds: vi.fn(async (user) => user.managed ?? []),
  assertCourseManager: vi.fn(async () => { throw Object.assign(new Error('Forbidden'), { status: 403 }); }),
}));
const { buildDiscussionThreads, listDiscussion, postDiscussion, markDiscussionRead, deleteDiscussion } = await import('../src/services/discussions.js');

describe('lesson discussions', () => {
  it('keeps nested replies visible and includes moderation permission', () => {
    const rows = [{ id: 'deep', parent_comment_id: 'reply', user_id: 'other' },
      { id: 'root', parent_comment_id: null, user_id: 'author' },
      { id: 'reply', parent_comment_id: 'root', user_id: 'other' }];
    const [authorView] = buildDiscussionThreads(rows, 'author', false);
    expect(authorView.can_delete).toBe(true);
    expect(authorView.replies[0].replies[0]).toMatchObject({ id: 'deep', can_delete: false });
    const [staffView] = buildDiscussionThreads(rows, 'staff', true);
    expect(staffView.replies[0].can_delete).toBe(true);
  });

  it('won’t list comments for a learner who cannot access the lesson', async () => {
    db.$queryRawUnsafe.mockReset().mockResolvedValueOnce([{ can_discuss: false }]);
    await expect(listDiscussion('course', 'lesson', { id: 'learner' })).rejects.toMatchObject({ status: 403 });
    expect(db.$queryRawUnsafe).toHaveBeenCalledTimes(1);
  });

  it('limits marking read to the signed-in recipient', async () => {
    db.$executeRawUnsafe.mockReset().mockResolvedValueOnce(1);
    await markDiscussionRead('recipient', null);
    expect(db.$executeRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('WHERE recipient_id=$1::uuid'), 'recipient', null);
  });

  it('rejects a parent outside the lesson and leaves notifications unwritten', async () => {
    const tx = { $queryRawUnsafe: vi.fn().mockResolvedValueOnce([{ can_discuss: true }]).mockResolvedValueOnce([{ depth: null }]), $executeRawUnsafe: vi.fn() };
    db.$transaction.mockImplementationOnce((work) => work(tx));
    await expect(postDiscussion('course', 'lesson', { id: 'learner' }, { parent_comment_id: 'parent', content: 'Reply', mention_ids: [] })).rejects.toMatchObject({ status: 404 });
    expect(tx.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('does not let an unrelated learner delete another author’s comment', async () => {
    db.$queryRawUnsafe.mockReset().mockResolvedValueOnce([{ user_id: 'other', course_id: 'course' }]);
    db.$executeRawUnsafe.mockReset();
    await expect(deleteDiscussion('comment', { id: 'learner' })).rejects.toMatchObject({ status: 403 });
    expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});
