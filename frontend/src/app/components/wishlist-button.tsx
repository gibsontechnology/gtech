import { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { Link } from 'react-router';
import { useAuthStore } from '../store/authStore';
import { api } from '../utils/api';
import { Button } from './ui/button';

export function WishlistButton({ productId }: { productId: string }) {
  const user = useAuthStore((state) => state.user);
  const authenticated = useAuthStore((state) => state.isAuthenticated());
  if (!authenticated) return <Button variant="outline" asChild>
    <Link to={`/login?redirect=${encodeURIComponent('/store/product/' + productId)}`}>
      <Heart aria-hidden="true" /> Save to wishlist
    </Link>
  </Button>;
  return <WishlistToggle key={`${user?.id}:${productId}`} productId={productId} />;
}

function WishlistToggle({ productId }: { productId: string }) {
  const [saved, setSaved] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const endpoint = `/ecommerce/wishlist/${productId}`;

  useEffect(() => {
    let active = true;
    api.get<{ saved: boolean }>(endpoint)
      .then((result) => { if (active) setSaved(result.saved); })
      .catch(() => { if (active) setError('Unable to check your wishlist.'); });
    return () => { active = false; };
  }, [endpoint, refresh]);

  async function toggle() {
    setBusy(true);
    setError('');
    try {
      if (saved) await api.delete(endpoint);
      else await api.put(endpoint, {});
      setSaved(!saved);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update your wishlist.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-1">
    <Button variant="outline" aria-pressed={saved ?? false} disabled={busy || saved === undefined} onClick={() => void toggle()}>
      <Heart aria-hidden="true" className={saved ? 'fill-current' : undefined} />
      {saved ? 'Saved to wishlist' : 'Save to wishlist'}
    </Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {error && saved === undefined && <Button size="sm" variant="ghost" onClick={() => {
      setError(''); setRefresh((current) => current + 1);
    }}>Try again</Button>}
  </div>;
}
