import { useEffect, useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';

type Translation = {
  language: string;
  language_name: string;
  title: string;
  description: string;
  short_description: string;
  section_titles: Record<string, string>;
};
type Section = { id: string; title: string; sub_sections?: Section[] };
const empty: Translation = { language: '', language_name: '', title: '', description: '', short_description: '', section_titles: {} };

export function flattenCourseSections<T extends { sub_sections?: T[] }>(sections: T[] = []): T[] {
  return sections.flatMap(section => [section, ...flattenCourseSections(section.sub_sections)]);
}

export function useCourseTranslation(courseId?: string) {
  const [loaded, setLoaded] = useState<{ courseId: string; rows: Translation[] }>();
  const [preferred, setPreferred] = useState<{ courseId: string; language: string }>();
  const rows = loaded && loaded.courseId === courseId ? loaded.rows : [];
  const language = preferred && preferred.courseId === courseId ? preferred.language : '';

  useEffect(() => {
    if (!courseId) return;
    let active = true;
    try {
      setPreferred({ courseId, language: localStorage.getItem('gtech-course-language:' + courseId) ?? '' });
    } catch {
      setPreferred({ courseId, language: '' });
    }
    api.get<Translation[]>('/courses/' + courseId + '/translations')
      .then(rows => { if (active) setLoaded({ courseId, rows }); })
      .catch(() => { if (active) setLoaded(undefined); });
    return () => { active = false; };
  }, [courseId]);

  function select(language: string) {
    if (!courseId) return;
    setPreferred({ courseId, language });
    try { localStorage.setItem('gtech-course-language:' + courseId, language); } catch {}
  }
  return { rows, translation: rows.find(row => row.language === language), select };
}

export function CourseLanguageSelect({ rows, translation, select }: ReturnType<typeof useCourseTranslation>) {
  if (!rows.length) return null;
  return <label className="inline-flex flex-wrap items-center gap-2 text-sm">
    Course language
    <select className="rounded border bg-white px-2 py-1" value={translation?.language ?? ''}
      onChange={event => select(event.target.value)}>
      <option value="">Original language</option>
      {rows.map(row => <option key={row.language} value={row.language} lang={row.language}>{row.language_name}</option>)}
    </select>
  </label>;
}

export function CourseTranslationEditor({ courseId, sections }: { courseId: string; sections: Section[] }) {
  const url = '/courses/admin/' + courseId + '/translations';
  const [rows, setRows] = useState<Translation[]>();
  const [draft, setDraft] = useState(empty);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const sectionList = flattenCourseSections(sections);
  const refresh = async () => setRows(await api.get<Translation[]>(url));

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to update course translations.'); }
    finally { setBusy(false); }
  }

  return <details className="col-span-2 space-y-3 rounded border p-3" onToggle={event => {
    if (event.currentTarget.open && !rows && !busy) void run(refresh);
  }}>
    <summary className="cursor-pointer font-semibold">Course translations</summary>
    {rows && <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        const language = Intl.getCanonicalLocales(draft.language.trim())[0].toLowerCase();
        const section_titles = Object.fromEntries(sectionList
          .map(({ id }) => [id, draft.section_titles[id]?.trim()] as const).filter(([, title]) => title));
        await api.put(url + '/' + encodeURIComponent(language),{ ...draft, section_titles });
        setDraft({ ...draft, language });
        setEditing(true);
        setConfirming(false);
        await refresh();
        setMessage('Course translation saved.');
      });
    }}>
      <div className="flex flex-wrap gap-2">
        {rows.map(row => <Button key={row.language} type="button" size="sm" variant="outline"
          disabled={busy} onClick={() => { setDraft(row); setEditing(true); setConfirming(false); }}>
          {row.language_name}
        </Button>)}
        <Button type="button" size="sm" variant="ghost" disabled={busy}
          onClick={() => { setDraft(empty); setEditing(false); setConfirming(false); }}>New translation</Button>
      </div>
      <fieldset className="space-y-2 text-sm" disabled={busy}>
        <div className="grid gap-2 sm:grid-cols-2">
          <label>Language code<Input required maxLength={30} readOnly={editing} placeholder="fr"
            value={draft.language} onChange={event => setDraft({ ...draft, language:event.target.value })} /></label>
          <label>Language name<Input required maxLength={80} value={draft.language_name}
            onChange={event => setDraft({ ...draft, language_name:event.target.value })} /></label>
        </div>
        <label className="block">Translated course title<Input required maxLength={200} value={draft.title}
          onChange={event => setDraft({ ...draft, title:event.target.value })} /></label>
        <label className="block">Translated short description<Input maxLength={500} value={draft.short_description}
          onChange={event => setDraft({ ...draft, short_description:event.target.value })} /></label>
        <label className="block">Translated course description<Textarea required rows={4} maxLength={20000} value={draft.description}
          onChange={event => setDraft({ ...draft, description:event.target.value })} /></label>
        {sectionList.length > 0 && <details className="space-y-2">
          <summary>Translated section titles</summary>
          {sectionList.map(section => <label key={section.id} className="block">{section.title}
            <Input maxLength={200} value={draft.section_titles[section.id] ?? ''} onChange={event => setDraft({
              ...draft, section_titles:{ ...draft.section_titles, [section.id]:event.target.value },
            })} />
          </label>)}
        </details>}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>Save translation</Button>
        {editing && !confirming && <Button type="button" size="sm" variant="outline" disabled={busy}
          onClick={() => setConfirming(true)}>Remove translation</Button>}
        {confirming && <>
          <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void run(async () => {
            await api.delete(url + '/' + encodeURIComponent(draft.language));
            setDraft(empty);
            setEditing(false);
            setConfirming(false);
            await refresh();
            setMessage('Course translation removed.');
          })}>Confirm removal</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Keep translation</Button>
        </>}
      </div>
    </form>}
    {busy && <p role="status" className="text-sm">Updating translations…</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </details>;
}
