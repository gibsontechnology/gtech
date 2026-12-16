import { useEffect, useRef, useState } from 'react';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';

type Download = { id: string; filename: string; size_bytes: number };

export function downloadFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Downloads({ path, admin }: { path: string; admin?: boolean }) {
  const [files, setFiles] = useState<Download[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [confirmId, setConfirmId] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let current = true;
    api.get<Download[]>(path).then(data => { if (current) setFiles(data); })
      .catch(() => { if (current) setError('Unable to load downloadable files.'); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [path]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to update files.'); }
    finally { setBusy(false); }
  }

  return <section className="space-y-2">
    {(admin || files.length > 0) && <h3 className="font-semibold">Digital downloads</h3>}
    {admin && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault();
      const file = input.current?.files?.[0];
      if (!file) return;
      void run(async () => {
        const form = new FormData();
        form.append('file', file);
        const saved = await api.postForm<Download>(path, form);
        setFiles(current => [...current, saved]);
        if (input.current) input.current.value = '';
      });
    }}>
      <label className="text-sm">Add a file for future purchases (10 MB maximum)<Input ref={input} type="file" required /></label>
      <Button type="submit" size="sm" variant="outline" disabled={busy}>Upload file</Button>
    </form>}
    {files.map(file => <div key={file.id} className="flex flex-wrap items-center gap-2 text-sm">
      <span>{file.filename} ({Math.max(1, Math.round(file.size_bytes / 1024))} KB)</span>
      {admin ? <>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmId(file.id)}>Retire file</Button>
        {confirmId === file.id && <>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void run(async () => {
            await api.delete(`${path}/${file.id}`);
            setFiles(current => current.filter(item => item.id !== file.id));
            setConfirmId('');
          })}>Confirm retirement</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmId('')}>Keep file</Button>
        </>}
      </> : <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
        downloadFile(await api.getBlob(`${path}/${file.id}`), file.filename);
      })}>Download</Button>}
    </div>)}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}

export function ProductDownloadsAdmin({ productId }: { productId: string }) {
  return <Downloads key={productId} admin path={`/ecommerce/admin/products/${productId}/downloads`} />;
}

export function OrderDownloads({ orderId }: { orderId: string }) {
  return <Downloads key={orderId} path={`/ecommerce/orders/${orderId}/downloads`} />;
}
