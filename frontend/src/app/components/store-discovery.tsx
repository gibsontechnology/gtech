import { useEffect, useState, type ReactNode } from 'react';
import { Package } from 'lucide-react';
import { Link } from 'react-router';
import { useAuthStore } from '../store/authStore';
import { api } from '../utils/api';
import { formatStoreAmount } from '../utils/store-money';
import { Button } from './ui/button';

type ProductSummary = {
  id: string;
  name: string;
  image_url: string | null;
  price: string;
  currency?: string;
  has_starting_price: boolean;
  in_stock: boolean;
};

type GuestView = { id: string; viewedAt: number };
const guestHistoryKey = 'gtech-store-recently-viewed';
const lifetime = 30 * 24 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const accountHistory = '/ecommerce/recently-viewed';

function loadGuestHistory(): GuestView[] {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(guestHistoryKey) ?? '[]');
    if (!Array.isArray(entries)) return [];
    const cutoff = Date.now() - lifetime;
    return entries.filter((entry): entry is GuestView =>
      typeof entry?.id === 'string' && uuid.test(entry.id) &&
      typeof entry.viewedAt === 'number' && entry.viewedAt > cutoff,
    ).slice(0, 20);
  } catch {
    return [];
  }
}

export function useRecordProductView(productId?: string) {
  const userId = useAuthStore((state) => state.isAuthenticated() ? state.user?.id : undefined);

  useEffect(() => {
    if (!productId) return;
    if (userId) {
      void api.put(`${accountHistory}/${productId}`, {}).catch(() => {});
      return;
    }
    try {
      const history = loadGuestHistory().filter(({ id }) => id !== productId);
      history.unshift({ id: productId, viewedAt: Date.now() });
      localStorage.setItem(guestHistoryKey, JSON.stringify(history.slice(0, 20)));
    } catch {
      // Product browsing also works when browser storage is disabled.
    }
  }, [userId, productId]);
}

function ProductShelf({ title, products, action }: { title: string; products: ProductSummary[]; action?: ReactNode }) {
  return <section className="mt-12 space-y-4" aria-label={title}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-2xl font-semibold">{title}</h2>
      {action}
    </div>
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {products.map((product) => <li key={product.id}>
        <Link className="block h-full overflow-hidden rounded-xl border bg-white hover:border-primary focus-visible:ring-2 focus-visible:ring-primary"
          to={`/store/product/${product.id}`}>
          <div className="flex aspect-[4/3] items-center justify-center bg-black/5">
            {product.image_url
              ? <img src={product.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
              : <Package aria-hidden="true" className="h-8 w-8 text-primary/50" />}
          </div>
          <div className="space-y-1 p-3">
            <p className="font-medium">{product.name}</p>
            <p className="text-sm">{product.has_starting_price ? 'From ' : ''}{formatStoreAmount(product.price, product.currency)}</p>
            {!product.in_stock && <p className="text-xs text-black/60">Out of stock</p>}
          </div>
        </Link>
      </li>)}
    </ul>
  </section>;
}

export function RelatedProducts({ productId }: { productId: string }) {
  const [products, setProducts] = useState<ProductSummary[]>([]);
  useEffect(() => {
    let active = true;
    setProducts([]);
    api.get<ProductSummary[]>(`/ecommerce/products/${productId}/related`)
      .then((items) => { if (active) setProducts(items); }).catch(() => {});
    return () => { active = false; };
  }, [productId]);
  return products.length ? <ProductShelf title="Related products" products={products} /> : null;
}

export function RecentlyViewedProducts() {
  const userId = useAuthStore((state) => state.isAuthenticated() ? state.user?.id : undefined);
  return <RecentlyViewed key={userId ?? 'guest'} signedIn={Boolean(userId)} />;
}

function RecentlyViewed({ signedIn }: { signedIn: boolean }) {
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [canClear, setCanClear] = useState(false);
  useEffect(() => {
    let active = true;
    const ids = signedIn ? [] : loadGuestHistory().map(({ id }) => id);
    if (!signedIn && !ids.length) return;
    const path = signedIn ? accountHistory : '/ecommerce/product-summaries?' + new URLSearchParams({ ids: ids.join(',') });
    api.get<ProductSummary[]>(path)
      .then((items) => { if (active) setProducts(items); })
      .catch(() => {})
      .finally(() => { if (active) setCanClear(true); });
    return () => { active = false; };
  }, [signedIn]);

  async function clearHistory() {
    setClearing(true);
    setError(false);
    try {
      if (signedIn) await api.delete(accountHistory);
      else localStorage.removeItem(guestHistoryKey);
      setProducts([]);
      setCanClear(false);
      setCleared(true);
    } catch {
      setError(true);
    } finally {
      setClearing(false);
    }
  }

  const clearButton = <Button variant="outline" size="sm" disabled={clearing}
    onClick={() => void clearHistory()}>Clear history</Button>;
  return <>
    {products.length > 0
      ? <ProductShelf title="Recently viewed" products={products} action={clearButton} />
      : canClear && <div className="mt-8">{clearButton}</div>}
    {error && <p role="alert" className="mt-3 text-sm text-destructive">Unable to clear product history.</p>}
    {cleared && <p role="status" className="mt-3 text-sm">Product history cleared.</p>}
  </>;
}
