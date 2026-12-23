import { useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';

type Source = { id: string; title: string; source_url?: string | null };

export function AssignmentSources({ assessmentId }: { assessmentId: string }) {
  const base = `/courses/assessments/${assessmentId}/similarity-sources`;
  const [sources,setSources] = useState<Source[]>();
  const [title,setTitle] = useState('');
  const [url,setUrl] = useState('');
  const [body,setBody] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to update comparison sources.'); }
    finally { setBusy(false); }
  }

  return <details className="space-y-3 rounded border p-3" onToggle={event => {
    if (event.currentTarget.open && !sources) void run(async () => setSources(await api.get<Source[]>(base)));
  }}>
    <summary className="cursor-pointer text-sm font-semibold">Assignment comparison sources</summary>
    {sources?.map(source => <div className="flex flex-wrap items-center gap-2 text-sm" key={source.id}>
      <span>{source.title}</span>
      {source.source_url && <a className="underline" href={source.source_url} target="_blank" rel="noreferrer">View source</a>}
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => {
        await api.delete(`${base}/${source.id}`);
        setSources(current => current?.filter(row => row.id !== source.id));
      })}>Remove</Button>
    </div>)}
    {sources && <form className="space-y-2 text-sm" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        const source = await api.post<Source>(base,{title,source_url:url.trim() || null,body});
        setSources(current => [...(current ?? []),source]);
        setTitle(''); setUrl(''); setBody('');
      });
    }}>
      <label>Source title<Input required maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>Source link (optional)<Input type="url" maxLength={2048} value={url} onChange={event => setUrl(event.target.value)} /></label>
      <label>Reference text<Textarea rows={5} required maxLength={100000} value={body} onChange={event => setBody(event.target.value)} /></label>
      <Button type="submit" size="sm" disabled={busy || sources.length>=30}>Add source</Button>
    </form>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </details>;
}
