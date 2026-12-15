import { useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';

export type Competency = { id: string; title: string; description: string; assessment_ids: string[] };
export type CompetencySettings = { competencies: Competency[]; revision: number };
export type CompetencyProgress = {
  id: string; status: 'demonstrated' | 'needs_practice' | 'pending' | 'needs_mapping'; passed: number; total: number;
};
const labels = {
  demonstrated: 'Demonstrated', needs_practice: 'Needs practice', pending: 'Awaiting evidence',
  needs_mapping: 'Assessment mapping needs attention',
};

type Evidence = { id: string; title: string; lesson_title: string; section_title: string };

export function CourseCompetencies({ settings, assessments, path, onSaved }: {
  settings: CompetencySettings;
  assessments: Evidence[];
  path: string;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(settings.competencies);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const known = new Set(assessments.map(({ id }) => id));
  const valid = draft.every((item) => item.title.trim() && item.assessment_ids.length > 0 &&
    item.assessment_ids.every((id) => known.has(id)));

  function update(id: string, patch: Partial<Competency>) {
    setDraft((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      await api.put(`${path}/competencies`, { revision: settings.revision, competencies: draft });
      setSaved(true);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save competencies.');
    } finally {
      setSaving(false);
    }
  }

  return <details className="rounded border p-3">
    <summary className="cursor-pointer text-sm font-semibold">Course competencies</summary>
    <form className="mt-3 space-y-3" onSubmit={(event) => { event.preventDefault(); if (valid) void save(); }}>
      <p className="text-sm text-black/60">A learner demonstrates a competency by passing every assessment mapped to it.</p>
      {assessments.length === 0 && <p className="text-sm">Add an assessment in the course builder to define competency evidence.</p>}
      <fieldset disabled={saving || saved} className="space-y-3">
        {draft.map((item) => {
          const missing = item.assessment_ids.filter((id) => !known.has(id));
          return <fieldset key={item.id} className="space-y-2 rounded border p-3">
            <legend className="px-1 text-sm font-medium">{item.title || 'New competency'}</legend>
            <label className="block text-sm">Competency name<Input required maxLength={120} value={item.title}
              onChange={(event) => update(item.id, { title: event.target.value })} /></label>
            <label className="block text-sm">Description<Textarea rows={2} maxLength={1000} value={item.description}
              onChange={(event) => update(item.id, { description: event.target.value })} /></label>
            <fieldset className="max-h-44 space-y-1 overflow-y-auto"><legend className="text-sm font-medium">Assessment evidence</legend>
              {assessments.map((assessment) => {
                const checked = item.assessment_ids.includes(assessment.id);
                return <label className="flex items-start gap-2 text-sm" key={assessment.id}>
                  <input type="checkbox" checked={checked} disabled={!checked && item.assessment_ids.length >= 30}
                    onChange={() => update(item.id, { assessment_ids: checked
                      ? item.assessment_ids.filter((id) => id !== assessment.id)
                      : [...item.assessment_ids, assessment.id] })} />
                  {assessment.section_title} / {assessment.lesson_title} / {assessment.title}
                </label>;
              })}
            </fieldset>
            {missing.length > 0 && <div className="space-y-1 text-sm">
              <p>Some mapped assessments were removed. Clear those mappings and select replacement evidence.</p>
              <Button type="button" variant="outline" size="sm"
                onClick={() => update(item.id, { assessment_ids: item.assessment_ids.filter((id) => known.has(id)) })}>Clear removed assessments</Button>
            </div>}
            <Button type="button" variant="outline" size="sm" onClick={() => setDraft((items) => items.filter(({ id }) => id !== item.id))}>Remove competency</Button>
          </fieldset>;
        })}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={!assessments.length || draft.length >= 30}
            onClick={() => setDraft((items) => [...items, { id: crypto.randomUUID(), title: '', description: '', assessment_ids: [] }])}>Add competency</Button>
          <Button size="sm" type="submit" disabled={!valid}>{saving ? 'Saving…' : saved ? 'Saved' : 'Save competencies'}</Button>
        </div>
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  </details>;
}

export function CompetencyResults({ competencies, progress }: { competencies: Competency[]; progress: CompetencyProgress[] }) {
  if (!competencies.length) return null;
  const byId = new Map(progress.map((item) => [item.id, item]));
  return <section className="space-y-2">
    <h4 className="font-semibold">Competency progress</h4>
    <ul className="divide-y">{competencies.map((item) => {
      const evidence = byId.get(item.id);
      return <li key={item.id} className="py-2 text-sm">
        <p className="font-medium">{item.title}</p>
        {item.description && <p className="text-black/60">{item.description}</p>}
        {evidence && <p>{labels[evidence.status]} · {evidence.passed} of {evidence.total} assessments passed</p>}
      </li>;
    })}</ul>
  </section>;
}
