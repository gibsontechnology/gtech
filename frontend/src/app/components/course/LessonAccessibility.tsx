import { useEffect, useState } from 'react';
import { api } from '../../utils/api';
import { downloadFile } from '../store-downloads';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';

type Language = { language: string; language_name: string; transcript: string; captions: string | null;
  translated_title?:string;translated_notes?:string };
const blank: Language = { language: 'en', language_name: 'English', transcript: '', captions: null,translated_title:'',translated_notes:'' };

export function EditLessonAccessibility({ lessonId }: { lessonId: string }) {
  const path = `/courses/lessons/${lessonId}/accessibility`;
  const [languages, setLanguages] = useState<Language[]>();
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to save language resources.'); }
    finally { setBusy(false); }
  }

  return <details className="my-4 space-y-2 rounded-lg border bg-white p-4" onToggle={event => {
    if (event.currentTarget.open && !languages) void run(async () => setLanguages(await api.get<Language[]>(path)));
  }}>
    <summary className="cursor-pointer font-semibold">Lesson language, captions and transcripts</summary>
    {languages && <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        await api.put(`${path}/${encodeURIComponent(draft.language)}`, { ...draft, captions: draft.captions?.trim() || null });
        setLanguages(await api.get<Language[]>(path));
        setMessage('Language resources saved.');
      });
    }}>
      <div className="flex flex-wrap gap-2">
        {languages.map(row => <Button key={row.language} size="sm" type="button" variant="outline"
          onClick={() => setDraft(row)}>{row.language_name}</Button>)}
        <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(blank)}>New language</Button>
      </div>
      <label className="block text-sm">Translated lesson title<Input maxLength={200} value={draft.translated_title??''}
        onChange={event=>setDraft({...draft,translated_title:event.target.value})} /></label>
      <label className="block text-sm">Translated lesson notes<Textarea rows={5} maxLength={100000} value={draft.translated_notes??''}
        onChange={event=>setDraft({...draft,translated_notes:event.target.value})} /></label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">Language code<Input required maxLength={30} value={draft.language}
          onChange={event => setDraft({ ...draft, language: event.target.value })} /></label>
        <label className="text-sm">Language name<Input required maxLength={80} value={draft.language_name}
          onChange={event => setDraft({ ...draft, language_name: event.target.value })} /></label>
      </div>
      <label className="block text-sm">Transcript<Textarea rows={4} maxLength={100000} value={draft.transcript}
        onChange={event => setDraft({ ...draft, transcript: event.target.value })} /></label>
      <label className="block text-sm">WebVTT captions<Textarea rows={5} maxLength={100000} value={draft.captions ?? ''}
        onChange={event => setDraft({ ...draft, captions: event.target.value })} /></label>
      <p className="text-xs">The browser displays caption tracks for direct video files. Clear both fields and save to remove a language.</p>
      <Button type="submit" size="sm" disabled={busy}>Save language resources</Button>
    </form>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </details>;
}

export function useLessonResources(courseId?: string, lessonId?: string) {
  const [resources, setResources] = useState<{ lessonId: string; rows: Language[]; tracks: Record<string,string> }>();
  useEffect(() => {
    if (!courseId || !lessonId) return;
    let active = true;
    const urls: string[] = [];
    api.get<Language[]>(`/courses/${courseId}/lessons/${lessonId}/accessibility`).then(rows => {
      if (!active) return;
      const tracks: Record<string, string> = {};
      for (const row of rows) {
        if (!row.captions) continue;
        const url = URL.createObjectURL(new Blob([row.captions], { type: 'text/vtt' }));
        urls.push(url);
        tracks[row.language] = url;
      }
      setResources({ lessonId, rows, tracks });
    }).catch(() => { if (active) setResources(undefined); });
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [courseId, lessonId]);
  return resources?.lessonId === lessonId ? resources : undefined;
}

export function LessonTranscripts({ rows, title }: { rows: Language[]; title: string }) {
  return <div className="mb-8 space-y-2">{rows.filter(row => row.transcript).map(row =>
    <details key={row.language} className="space-y-2 rounded-lg border p-3 text-sm" lang={row.language}>
      <summary className="cursor-pointer font-medium">Transcript · {row.language_name}</summary>
      <p className="whitespace-pre-wrap">{row.transcript}</p>
      <Button size="sm" variant="outline" onClick={() => downloadFile(
        new Blob([`${title}\n\n${row.transcript}`], { type: 'text/plain;charset=utf-8' }), `lesson-transcript-${row.language}.txt`,
      )}>Download transcript</Button>
    </details>,
  )}</div>;
}

export function TranslatedLesson({rows,title,preferredLanguage}: {rows:Language[];title:string;preferredLanguage?:string}) {
  const [selected,setSelected]=useState<string>();
  const translations=rows.filter(row=>row.translated_title||row.translated_notes);
  const row=translations.find(item=>item.language.toLowerCase()===(selected??preferredLanguage??'').toLowerCase());
  if(!translations.length) return null;
  return <section className="mb-5 space-y-2 rounded border p-4">
    <label className="text-sm">Lesson translation<select className="mt-1 block rounded border p-2" value={row?.language??''}
      onChange={event=>setSelected(event.target.value)}>
      <option value="">Choose a language</option>
      {translations.map(item=><option value={item.language} key={item.language}>{item.language_name}</option>)}
    </select></label>
    {row && <div lang={row.language} dir="auto">
      <h2 className="text-lg font-semibold">{row.translated_title || title}</h2>
      <p className="whitespace-pre-wrap">{row.translated_notes}</p>
    </div>}
  </section>;
}
