import { useEffect, useState } from 'react';
import { api } from '../utils/api';
import { Button } from './ui/button';

const eventLabels = {
  placed: 'Order placed',
  paid: 'Payment received',
  processing: 'Preparing your order',
  shipped: 'Shipped',
  delivered: 'Delivered',
  completed: 'Order completed',
  cancelled: 'Order cancelled',
  expired: 'Order expired before payment',
  payment_failed: 'Payment failed and order cancelled',
};

type Timeline = {
  tracking_number: string | null;
  shipping_carrier: string | null;
  events: {
    id: string;
    kind: keyof typeof eventLabels;
    occurred_at: string;
    tracking_number: string | null;
    shipping_carrier: string | null;
  }[];
};

export function OrderTimeline({ path, version }: { path: string; version?: string }) {
  const [timeline, setTimeline] = useState<Timeline>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    api.get<Timeline>(path)
      .then((result) => { if (active) setTimeline(result); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path, version, refresh]);

  return <section aria-label="Fulfillment timeline" className="space-y-2 rounded-lg border p-4">
    <h3 className="font-semibold">Fulfillment timeline</h3>
    {loading && <p role="status" className="text-sm">Loading timeline…</p>}
    {error && <p role="alert" className="text-sm text-destructive">Unable to load the latest timeline.</p>}
    {timeline?.tracking_number && <p className="break-words text-sm">
      Tracking number <span className="font-mono">{timeline.tracking_number}</span>
      {timeline.shipping_carrier && <span className="text-black/60"> · {timeline.shipping_carrier}</span>}
    </p>}
    {timeline && (timeline.events.length ? <ol className="space-y-3 border-l pl-4">
      {timeline.events.map((event) => <li key={event.id} className="text-sm">
        <p>{eventLabels[event.kind] ?? event.kind}</p>
        <time className="text-xs text-black/60" dateTime={event.occurred_at}>
          {new Date(event.occurred_at).toLocaleString()}
        </time>
        {event.tracking_number && event.tracking_number !== timeline.tracking_number && <p className="break-words text-xs">
          {event.tracking_number}{event.shipping_carrier && ` · ${event.shipping_carrier}`}
        </p>}
      </li>)}
    </ol> : <p className="text-sm">No fulfillment events are recorded for this order.</p>)}
    <Button variant="outline" size="sm" disabled={loading} onClick={() => setRefresh((current) => current + 1)}>
      Refresh timeline
    </Button>
  </section>;
}
