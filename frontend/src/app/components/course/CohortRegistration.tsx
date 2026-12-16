import { useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

type Setting = { self_registration?: boolean; registration_open?: string | null; registration_close?: string | null; seat_limit?: number | null };
type Cohort = Setting & { id: string; title: string; state: 'member' | 'waitlisted' | null };

function fieldDate(value: string | null | undefined) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function EditCohortRegistration({ path, settings, onSaved }: {
  path: string; settings: Setting; onSaved: () => Promise<void>;
}) {
  const [allowed, setAllowed] = useState(Boolean(settings.self_registration));
  const [opening, setOpening] = useState(fieldDate(settings.registration_open));
  const [closing, setClosing] = useState(fieldDate(settings.registration_close));
  const [seats, setSeats] = useState(String(settings.seat_limit ?? ''));
  const [state, setState] = useState('');
  const [busy, setBusy] = useState(false);

  return <form className="space-y-2 rounded border p-3 text-sm" onSubmit={async event => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.put(path, {
        self_registration: allowed, registration_open: opening ? new Date(opening).toISOString() : null,
        registration_close: closing ? new Date(closing).toISOString() : null, seat_limit: seats ? Number(seats) : null,
      });
      await onSaved();
      setState('Registration settings saved.');
    } catch (failure) {
      setState(failure instanceof Error ? failure.message : 'Unable to save registration settings.');
    } finally { setBusy(false); }
  }}>
    <h3 className="font-semibold">Cohort registration</h3>
    <label className="flex items-center gap-2"><input type="checkbox" checked={allowed}
      onChange={event => setAllowed(event.target.checked)} /> Allow enrolled learners to register</label>
    <div className="grid gap-2 sm:grid-cols-3">
      <label>Opens (local time)<Input type="datetime-local" value={opening} onChange={event => setOpening(event.target.value)} /></label>
      <label>Closes (local time)<Input type="datetime-local" value={closing} onChange={event => setClosing(event.target.value)} /></label>
      <label>Seat limit<Input type="number" min={1} max={10000} value={seats} placeholder="Unlimited" onChange={event => setSeats(event.target.value)} /></label>
    </div>
    <Button size="sm" type="submit" disabled={busy}>Save registration</Button>
    {state && <p role="status">{state}</p>}
  </form>;
}

export function LearnerCohortRegistration({ courseId }: { courseId: string }) {
  const path = `/courses/${courseId}/cohort-registration`;
  const [cohorts, setCohorts] = useState<Cohort[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to load cohort registration.'); }
    finally { setBusy(false); }
  }

  return <details className="my-3 space-y-2 rounded border p-3 text-sm" onToggle={event => {
    if (event.currentTarget.open) void run(async () => setCohorts(await api.get<Cohort[]>(path)));
  }}>
    <summary className="cursor-pointer font-medium">Cohort registration</summary>
    {cohorts?.length === 0 && <p>No cohorts are currently available for registration.</p>}
    {cohorts?.map(cohort => {
      const open = (!cohort.registration_open || Date.parse(cohort.registration_open) <= Date.now())
        && (!cohort.registration_close || Date.parse(cohort.registration_close) > Date.now());
      return <div key={cohort.id} className="space-y-1 border-t pt-2">
        <p className="font-medium">{cohort.title}</p>
        {cohort.registration_open && <p>Opens {new Date(cohort.registration_open).toLocaleString()}</p>}
        {cohort.registration_close && <p>Closes {new Date(cohort.registration_close).toLocaleString()}</p>}
        {cohort.state === 'member' ? <p>Registered</p> : <>
          {cohort.state === 'waitlisted' && <p>On the waitlist</p>}
          <Button type="button" size="sm" variant="outline" disabled={busy || (!open && !cohort.state)}
            onClick={() => void run(async () => {
              const { state } = await api.put<{state: Cohort['state']}>(`${path}/${cohort.id}`, { join: cohort.state !== 'waitlisted' });
              setCohorts(items => items?.map(item => item.id === cohort.id ? { ...item, state } : item));
            })}>{cohort.state === 'waitlisted' ? 'Leave waitlist' : open ? 'Register' : 'Registration closed'}</Button>
        </>}
      </div>;
    })}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </details>;
}
