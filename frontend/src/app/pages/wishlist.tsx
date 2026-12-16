import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../components/ui/button';
import { GlassCard } from '../components/glass-card';
import { useAuthStore } from '../store/authStore';
import { api } from '../utils/api';

type Wish = { id: string; name: string; available: boolean };
const endpoint = '/ecommerce/wishlist';

export function Wishlist() {
  const user = useAuthStore((state) => state.user);
  const authenticated = useAuthStore((state) => state.isAuthenticated());
  return <main className="mx-auto max-w-4xl px-4 pb-20 pt-24">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-4xl">Wishlist</h1>
      <Button asChild variant="outline"><Link to="/store">Browse store</Link></Button>
    </div>
    {authenticated ? <WishlistItems key={user?.id} /> : <Button asChild>
      <Link to="/login?redirect=%2Fstore%2Fwishlist">Sign in to view your wishlist</Link>
    </Button>}
  </main>;
}

function WishlistItems() {
  const [items, setItems] = useState<Wish[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string>();
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    api.get<Wish[]>(endpoint)
      .then((list) => { if (active) setItems(list); })
      .catch(() => { if (active) setError('Unable to load your wishlist.'); });
    return () => { active = false; };
  }, [refresh]);

  async function remove(id: string) {
    setError('');
    setBusy(id);
    try {
      await api.delete(`${endpoint}/${id}`);
      setItems((current) => current?.filter((item) => item.id !== id));
    } catch {
      setError('Unable to remove this item.');
    } finally {
      setBusy(undefined);
    }
  }

  return <GlassCard className="space-y-3 p-5">
    {error && <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-destructive">{error}</p>
      {!items && <Button variant="outline" onClick={() => {
        setError(''); setRefresh((current) => current + 1);
      }}>Try again</Button>}
    </div>}
    {!items && !error && <p role="status">Loading your wishlist…</p>}
    {items?.length === 0 && <p>Save a product from its detail page to see it here.</p>}
    <ul className="divide-y">
      {items?.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        {item.available
          ? <Link className="font-medium underline" to={`/store/product/${item.id}`}>{item.name}</Link>
          : <span>{item.name} · Unavailable</span>}
        <Button variant="ghost" size="sm" disabled={Boolean(busy)} aria-label={`Remove ${item.name} from wishlist`}
          onClick={() => void remove(item.id)}>Remove</Button>
      </li>)}
    </ul>
  </GlassCard>;
}
