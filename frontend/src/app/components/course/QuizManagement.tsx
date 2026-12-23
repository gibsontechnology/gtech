import { useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { downloadFile } from '../store-downloads';

type Learner = { id: string; user_name?: string; user_email: string; status: string };
type Item = {
  question_id: string; question_text: string; max_points: number;
  shown: number; fully_correct: number; skipped: number; average_percent: number;
};

export function QuizManagement({ assessmentId, courseId, poolSize, bankSize, onImport }: {
  assessmentId: string; courseId: string; poolSize?: number; bankSize: number; onImport:() => Promise<void>;
}) {
  const base = `/courses/assessments/${assessmentId}`;
  const [pool, setPool] = useState(String(poolSize ?? ''));
  const [time, setTime] = useState('150');
  const [learnerId, setLearnerId] = useState('');
  const [learners, setLearners] = useState<Learner[]>();
  const [items, setItems] = useState<Item[]>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [qti,setQti]=useState<File>();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to update quiz.'); }
    finally { setBusy(false); }
  }

  return <details className="rounded-lg border p-3 text-sm">
    <summary className="cursor-pointer font-medium">Quiz settings and item analysis</summary>
    <div className="mt-3 flex flex-wrap items-end gap-2">
      <Button type="button" variant="outline" size="sm" disabled={busy || !bankSize} onClick={()=>void run(async()=>{
        downloadFile(await api.getBlob(`${base}/qti`),`quiz-${assessmentId}.zip`);
      })}>Export QTI package</Button>
      <label>Import QTI choice questions<Input type="file" accept=".zip,application/zip"
        onChange={event=>setQti(event.currentTarget.files?.[0])} /></label>
      <Button type="button" variant="outline" size="sm" disabled={busy || !qti} onClick={()=>void run(async()=>{
        if(!qti) return;
        const form=new FormData();form.append('package',qti);
        const {imported}=await api.postForm<{imported:number}>(`${base}/qti`,form);
        setQti(undefined);
        await onImport();
        setMessage(`Imported ${imported} question(s).`);
      })}>Import package</Button>
    </div>
    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault();
      void run(async () => {
        await api.put(`${base}/question-pool`, { question_pool_size: pool === '' ? null : Number(pool) });
        setMessage('Question pool saved.');
      });
    }}>
      <label>Random questions per attempt (bank of {bankSize})
        <Input type="number" min={1} max={Math.min(200, bankSize)} value={pool}
          onChange={(event) => setPool(event.target.value)} placeholder="All in order" />
      </label>
      <Button type="submit" variant="outline" size="sm" disabled={busy}>Save pool</Button>
    </form>
    <div className="mt-3">
      {!learners ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => {
        const roster = await api.get<Learner[]>(`/courses/admin/${courseId}/enrollments`);
        setLearners(roster.filter((row) => row.status === 'active'));
      })}>Set learner time allowance</Button> : <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await api.put(`${base}/accommodations`, { enrollment_id: learnerId, time_percent: Number(time) });
          setMessage('Time allowance saved for future attempts.');
        });
      }}>
        <label>Active learner
          <select required className="mt-1 block rounded border p-2" value={learnerId} onChange={(event) => setLearnerId(event.target.value)}>
            <option value="">Select learner</option>
            {learners.map((row) => <option value={row.id} key={row.id}>{row.user_name || row.user_email}</option>)}
          </select>
        </label>
        <label>Time allowed (% of standard)
          <Input required type="number" min={100} max={400} value={time} onChange={(event) => setTime(event.target.value)} />
        </label>
        <Button type="submit" variant="outline" size="sm" disabled={busy}>Save allowance</Button>
      </form>}
    </div>
    <Button className="mt-3" variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => {
      setItems(await api.get<Item[]>(`${base}/item-analysis`));
    })}>{items ? 'Refresh item analysis' : 'Load item analysis'}</Button>
    {items?.length === 0 && <p className="mt-2">There are no recorded item results yet.</p>}
    {!!items?.length && <div className="mt-2 overflow-x-auto"><table className="w-full text-left">
      <thead><tr>
        {['Question', 'Shown', 'Fully correct', 'Skipped', 'Average'].map((label) => <th key={label} scope="col" className="p-2">{label}</th>)}
      </tr></thead>
      <tbody>{items.map((item) => <tr key={JSON.stringify([item.question_id, item.question_text, item.max_points])}>
        <th scope="row" className="p-2 font-normal">{item.question_text} ({item.max_points} pt)</th>
        <td className="p-2">{item.shown}</td><td className="p-2">{item.fully_correct}</td>
        <td className="p-2">{item.skipped}</td><td className="p-2">{item.average_percent}%</td>
      </tr>)}</tbody>
    </table></div>}
    {message && <p className="mt-2" role="status">{message}</p>}
    {error && <p className="mt-2 text-destructive" role="alert">{error}</p>}
  </details>;
}
