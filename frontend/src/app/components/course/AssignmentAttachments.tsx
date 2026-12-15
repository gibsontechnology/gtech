import { useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';

export interface AssignmentAttachment {
  id: string;
  filename: string;
  size_bytes: number;
}

export interface RubricCriterion {
  title: string;
  description: string;
  max_points: number;
}

export interface AssignmentSubmission {
  id: string;
  revision: number;
  submission_text: string;
  submitted_at: string;
  status: 'submitted' | 'passed' | 'failed';
  score_percent?: number | null;
  feedback?: string | null;
  rubric?: RubricCriterion[];
  criterion_scores?: number[] | null;
  attachments: AssignmentAttachment[];
}

export function AssignmentAttachments({ files, submissionId, learner = false }: {
  files: AssignmentAttachment[];
  submissionId: string;
  learner?: boolean;
}) {
  const [downloading, setDownloading] = useState<string>();
  const [error, setError] = useState('');

  async function download(file: AssignmentAttachment) {
    setDownloading(file.id);
    setError('');
    try {
      const url = URL.createObjectURL(await api.getBlob(
        `/courses/assignment-submissions/${submissionId}/${learner ? 'my-attachments' : 'attachments'}/${file.id}`,
      ));
      const link = document.createElement('a');
      link.href = url;
      link.download = file.filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloading(undefined);
    }
  }

  if (!files.length) return null;
  return <div className="space-y-1">
    <ul className="space-y-1">
      {files.map((file) => <li key={file.id}>
        <Button variant="outline" size="sm" disabled={downloading !== undefined} onClick={() => void download(file)}>
          {downloading === file.id ? 'Downloading…' : `Download ${file.filename}`}
        </Button>
      </li>)}
    </ul>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
