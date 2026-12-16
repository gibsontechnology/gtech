import { useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

type Certificate = { certificate_number: string; learner_name: string; issued_at: string; revoked_at: string | null };

export function CertificateManagement({ courseId }: { courseId: string }) {
  const path = `/courses/admin/${courseId}/certificates`;
  const [certificates, setCertificates] = useState<Certificate[]>();
  const [selected, setSelected] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to update certificates.'); }
    finally { setBusy(false); }
  }

  return <details className="col-span-2 rounded border p-3 text-sm">
    <summary className="cursor-pointer font-medium">Issued certificates</summary>
    <Button className="mt-2" type="button" size="sm" variant="outline" disabled={busy}
      onClick={() => void run(async () => setCertificates(await api.get<Certificate[]>(path)))}>Load issued certificates</Button>
    {certificates?.length === 0 && <p className="mt-2">No certificates have been issued.</p>}
    {certificates?.map(record => <div className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2" key={record.certificate_number}>
      <span>{record.learner_name} · {record.certificate_number}</span>
      {record.revoked_at ? <span>Revoked</span> : <Button type="button" size="sm" variant="outline" disabled={busy}
        onClick={() => { setSelected(record.certificate_number); setReason(''); }}>Revoke</Button>}
      {selected === record.certificate_number && <form className="flex w-full flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const updated = await api.post<Pick<Certificate, 'revoked_at'>>(`${path}/${encodeURIComponent(selected)}/revoke`, { reason });
          setCertificates(current => current?.map(item => item.certificate_number === selected ? { ...item, ...updated } : item));
          setSelected('');
        });
      }}>
        <label>Revocation reason<Input required minLength={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <Button type="submit" size="sm" variant="destructive" disabled={busy}>Confirm revocation</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setSelected('')}>Keep certificate</Button>
      </form>}
    </div>)}
    {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
  </details>;
}
