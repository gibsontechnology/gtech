import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { FileText, Clock, CheckCircle2, AlertCircle } from 'lucide-react';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import { api } from '../../utils/api';
import { AssignmentAttachments, type AssignmentSubmission, type RubricCriterion } from './AssignmentAttachments';

interface Assessment {
  id: string;
  lesson_id: string;
  assessment_type: string;
  title: string;
  description?: string;
  instructions?: string;
  is_mandatory: boolean;
  passing_score?: number;
  time_limit_minutes?: number;
  order_index: number;
  rubric?: RubricCriterion[];
}

export function AssignmentViewer({
  assessment,
}: {
  assessment: Assessment;
}) {
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submission, setSubmission] = useState<AssignmentSubmission | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [editing, setEditing] = useState(false);
  const [loadingSubmission, setLoadingSubmission] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadCount, setLoadCount] = useState(0);

  useEffect(() => {
    let active = true;
    setLoadingSubmission(true);
    setLoadFailed(false);
    api.get<AssignmentSubmission | null>(`/courses/assessments/${assessment.id}/submissions/me`)
      .then((saved) => { if (active) setSubmission(saved); })
      .catch(() => { if (active) setLoadFailed(true); })
      .finally(() => { if (active) setLoadingSubmission(false); });
    return () => { active = false; };
  }, [assessment.id, loadCount]);

  const handleSubmit = async () => {
    if (!content.trim() && !files.length) {
      setError('Add a written response or an attachment.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const path = `/courses/assessments/${assessment.id}/submissions`;
      let saved: AssignmentSubmission;
      if (files.length) {
        const body = new FormData();
        body.append('submission', content);
        if (submission) body.append('expected_revision', String(submission.revision));
        for (const file of files) body.append('attachments', file);
        saved = await api.postForm<AssignmentSubmission>(path, body);
      } else {
        saved = await api.post<AssignmentSubmission>(path, { submission: content, expected_revision: submission?.revision });
      }
      setSubmission(saved);
      setContent('');
      setFiles([]);
      setEditing(false);
    } catch (err: any) {
      setError(err.message || 'Submission failed');
    } finally {
      setLoading(false);
    }
  };

  const isProject = assessment.assessment_type === 'project';
  const rubric = (editing ? assessment.rubric : submission?.rubric ?? assessment.rubric) ?? [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      {/* Header */}
      <div>
        <div className="flex items-center gap-3 mb-2">
          <FileText className="w-5 h-5 text-blue-600" />
          <h2 className="text-2xl font-bold">{assessment.title}</h2>
          {assessment.is_mandatory && (
            <span className="px-2 py-1 text-xs font-medium bg-red-100 text-red-700 rounded">
              Required
            </span>
          )}
        </div>
        {assessment.description && (
          <p className="text-black/60 mt-2">{assessment.description}</p>
        )}
      </div>

      {/* Details */}
      <div className="grid grid-cols-2 gap-4">
        <div className="rounded-lg bg-gray-50 p-4">
          <p className="text-xs text-black/50 uppercase tracking-widest mb-1">Type</p>
          <p className="font-semibold capitalize">{isProject ? 'Group Project' : 'Individual Assignment'}</p>
        </div>
        {assessment.time_limit_minutes && (
          <div className="rounded-lg bg-gray-50 p-4">
            <div className="flex items-center gap-2 mb-1">
              <Clock className="w-3 h-3" />
              <p className="text-xs text-black/50 uppercase tracking-widest">Time Limit</p>
            </div>
            <p className="font-semibold">{assessment.time_limit_minutes} minutes</p>
          </div>
        )}
      </div>

      {/* Instructions */}
      {assessment.instructions && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-blue-600 mt-0.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-blue-900 mb-2">Instructions</p>
              <p className="text-sm text-blue-800 whitespace-pre-wrap">{assessment.instructions}</p>
            </div>
          </div>
        </div>
      )}

      {/* Submission Status */}
      {rubric.length > 0 && <section className="rounded-lg border p-4">
        <h3 className="mb-2 font-semibold">Grading rubric</h3>
        <ul className="space-y-2">
          {rubric.map((criterion, index) => <li key={index} className="text-sm">
            <strong>{criterion.title}</strong> · {!editing && submission?.criterion_scores
              ? `${submission.criterion_scores[index]} / ${criterion.max_points}`
              : criterion.max_points} points
            {criterion.description && <p className="text-black/60">{criterion.description}</p>}
          </li>)}
        </ul>
      </section>}
      {loadingSubmission ? <p role="status">Loading submission…</p>
        : loadFailed ? <div className="space-y-2">
          <p role="alert">Unable to load your submission.</p>
          <Button variant="outline" onClick={() => setLoadCount((count) => count + 1)}>Retry</Button>
        </div>
        : submission && !editing ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="space-y-4"
        >
          <div className="bg-green-50 border border-green-200 rounded-lg p-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-green-600" />
              <p className="font-medium text-green-900">Revision {submission.revision} · {new Date(submission.submitted_at).toLocaleDateString()} · {submission.status === 'submitted' ? 'Awaiting grade' : submission.status === 'passed' ? 'Passed' : 'Needs revision'}</p>
            </div>
          </div>

          <div className="border rounded-lg p-4">
            <p className="text-xs text-black/50 uppercase tracking-widest mb-2">Your Submission</p>
            <p className="whitespace-pre-wrap text-black/70">{submission.submission_text}</p>
            <AssignmentAttachments files={submission.attachments ?? []} submissionId={submission.id} learner />
          </div>

          {(submission.feedback || submission.score_percent != null) && (
            <div className="bg-purple-50 border border-purple-200 rounded-lg p-4">
              <p className="text-xs text-purple-700 uppercase tracking-widest font-medium mb-2">Instructor Feedback</p>
              <p className="text-sm text-purple-900 whitespace-pre-wrap">{submission.feedback}</p>
              {submission.score_percent !== undefined && submission.score_percent !== null && (
                <div className="mt-3 pt-3 border-t border-purple-200">
                  <p className="text-sm font-semibold text-purple-900">Score: {submission.score_percent}%</p>
                </div>
              )}
            </div>
          )}
          {submission.status !== 'passed' && <Button variant="outline" onClick={() => {
            setContent(submission.submission_text);
            setError('');
            setEditing(true);
          }}>Resubmit assignment</Button>}
        </motion.div>
      ) : (
        /* Submission Form */
        <div className="space-y-4">
          <div>
            <label htmlFor={`submission-${assessment.id}`} className="block text-sm font-medium mb-2">Your Submission</label>
            <Textarea
              id={`submission-${assessment.id}`}
              maxLength={100000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={`Write your ${isProject ? 'project proposal' : 'submission'} here...`}
              className="min-h-64 font-mono text-sm"
            />
            <p className="text-xs text-black/40 mt-2">
              {content.length} characters
            </p>
          </div>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Attachments</span>
            <input type="file" className="block w-full" accept=".pdf,.png,.jpg,.jpeg,.txt,.md" multiple disabled={loading} onChange={(event) => {
              const selected = Array.from(event.currentTarget.files ?? []);
              if (selected.length > 3 || selected.some((file) => !file.size || file.size > 3 * 1024 * 1024)) {
                setFiles([]);
                event.currentTarget.value = '';
                setError('Choose up to three non-empty files, each 3 MB or smaller.');
                return;
              }
              setFiles(selected);
              setError('');
            }} />
            <span className="block text-black/60">PDF, JPEG, PNG, TXT or Markdown. Up to 3 files, 3 MB each.</span>
            {editing && <span className="block text-black/60">Attach every file you want included in the new revision. Earlier files stay in the submission history.</span>}
          </label>

          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <Button
            onClick={handleSubmit}
            disabled={loading || (!content.trim() && !files.length)}
            className="w-full bg-green-600 hover:bg-green-700"
            size="lg"
          >
            {loading ? 'Submitting...' : editing ? 'Submit revision' : 'Submit Assignment'}
          </Button>
          {editing && <Button variant="outline" disabled={loading} onClick={() => {
            setEditing(false);
            setFiles([]);
            setError('');
          }}>Cancel revision</Button>}
        </div>
      )}

      {/* Additional Resources */}
      <div className="bg-gray-50 rounded-lg p-4">
        <p className="text-sm font-medium mb-2">Tips for Success</p>
        <ul className="text-sm text-black/60 space-y-1">
          <li>• Review the instructions carefully</li>
          <li>• Check for clarity and completeness</li>
          <li>• Submit before the deadline</li>
          <li>• Proofread your work before submitting</li>
        </ul>
      </div>
    </motion.div>
  );
}
