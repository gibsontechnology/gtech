import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ShoppingCart, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../components/ui/button';
import { GlassCard } from '../components/glass-card';
import { api } from '../utils/api';
import { formatStoreAmount } from '../utils/store-money';
import { StoreSearchForm, type CategoryFacet } from '../components/store-search-form';
import { RecentlyViewedProducts } from '../components/store-discovery';

interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  original_price?: number | null;
  discounted_price?: number | null;
  image_url?: string;
  image_urls?: string[];
  category_name: string | null;
  in_stock: boolean;
  has_variants?: boolean;
  variant_start_price?: number | null;
}

type Catalog = { items: Product[]; page: number; page_size: number; total: number; categories: CategoryFacet[]; currency?: string };
type Category = { id: string; name: string; slug: string; description?: string | null };

export function Store() {
  const [params, setParams] = useSearchParams();
  const { categorySlug } = useParams();
  const [landing, setLanding] = useState<{ slug: string; category?: Category }>();
  const [categories, setCategories] = useState<Category[]>([]);
  const category = landing?.slug === categorySlug ? landing?.category : undefined;
  const unavailable = Boolean(categorySlug && landing?.slug === categorySlug && !category);
  const applied = new URLSearchParams(params);
  if (category) applied.set('category', category.id);
  const query = applied.toString();
  const [result, setResult] = useState<{ query: string; catalog: Catalog }>();
  const [failedQuery, setFailedQuery] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [activeImageByProduct, setActiveImageByProduct] = useState<Record<string, number>>({});
  const [failedImages, setFailedImages] = useState<Set<string>>(new Set());
  const catalog = result?.query === query ? result.catalog : undefined;
  const error = failedQuery === query;
  const loading = !catalog && !error;

  const markFailed = (url: string) => setFailedImages((prev) => new Set(prev).add(url));

  useEffect(() => {
    if (!categorySlug) {
      api.get<Category[]>('/ecommerce/categories').then(setCategories).catch(() => {});
      return;
    }
    let active = true;
    api.get<Category>(`/ecommerce/categories/slug/${encodeURIComponent(categorySlug)}`)
      .then(category => { if (active) setLanding({ slug: categorySlug, category }); })
      .catch(() => { if (active) setLanding({ slug: categorySlug }); });
    return () => { active = false; };
  }, [categorySlug]);

  useEffect(() => {
    if (categorySlug && !category) return;
    let active = true;
    api.get<Catalog>(`/ecommerce/products/search?${query}`)
      .then((next) => { if (active) { setResult({ query, catalog: next }); setFailedQuery(undefined); } })
      .catch(() => { if (active) setFailedQuery(query); });
    return () => { active = false; };
  }, [query, retry, category, categorySlug]);

  const pageCount = catalog ? Math.max(1, Math.ceil(catalog.total / catalog.page_size)) : 1;
  function pageLink(page: number) {
    const next = new URLSearchParams(params);
    if (page > 1) next.set('page', String(page));
    else next.delete('page');
    return `${categorySlug ? '/store/category/' + encodeURIComponent(categorySlug) : '/store'}?${next}`;
  }

  const getProductImages = (product: Product) => {
    const all = product.image_urls && product.image_urls.length > 0
      ? product.image_urls
      : (product.image_url ? [product.image_url] : []);
    return all;
  };

  const setActiveImage = (productId: string, idx: number) => {
    setActiveImageByProduct((prev) => ({ ...prev, [productId]: idx }));
  };

  return (
    <div className="min-h-screen pt-24 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          <h1 className="text-5xl mb-4 text-center">{category?.name ?? (unavailable ? 'Category unavailable' : 'Store')}</h1>
          <div className="mb-4 flex justify-center gap-2">
            <Button variant="outline" asChild><Link to="/store/wishlist">Wishlist</Link></Button>
            <Button variant="outline" asChild><Link to="/store/cart">Cart</Link></Button>
            {categorySlug && <Button variant="outline" asChild><Link to="/store">All categories</Link></Button>}
          </div>
          <p className="text-xl text-black/60 text-center mb-8">{category?.description || (!categorySlug ? 'Professional services and educational resources' : '')}</p>
          {!categorySlug && categories.length > 0 && <nav className="mb-6 flex flex-wrap justify-center gap-2" aria-label="Store categories">
            {categories.map(item => <Link key={item.id}
              className="rounded-full border px-4 py-2 text-sm hover:underline"
              to={`/store/category/${encodeURIComponent(item.slug)}`}>{item.name}</Link>)}
          </nav>}

          {!unavailable && (!categorySlug || category) && <StoreSearchForm key={query} query={query}
            categories={result?.catalog.categories ?? []} onSearch={setParams} fixedCategory={category?.name} />}

          {loading && !unavailable && <p role="status" className="text-center text-black/60 py-20">Loading products…</p>}
          {error && <div className="py-10 text-center">
            <p role="alert" className="mb-3">Unable to load products. Check your filters or try again.</p>
            <Button variant="outline" onClick={() => { setFailedQuery(undefined); setRetry((n) => n + 1); }}>Try again</Button>
          </div>}
          {catalog && !error && <p role="status" className="mb-4 text-sm text-black/60">
            {catalog.total.toLocaleString()} {catalog.total === 1 ? 'product' : 'products'}
          </p>}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {!error && catalog?.items.map((product, index) => (
              <motion.div key={product.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: index * 0.1 }}>
                <GlassCard className="overflow-hidden h-full flex flex-col" hover>
                  <div className="bg-gradient-to-br from-primary/20 to-primary/5 overflow-hidden">
                    {(() => {
                      const images = getProductImages(product);
                      const activeIdx = Math.min(activeImageByProduct[product.id] ?? 0, Math.max(images.length - 1, 0));
                      const activeUrl = images[activeIdx];
                      return (
                        <>
                          <div className="h-40 flex items-center justify-center overflow-hidden">
                            {activeUrl && !failedImages.has(activeUrl) ? (
                              <img
                                src={activeUrl}
                                alt={product.name}
                                className="h-full w-full object-cover"
                                referrerPolicy="no-referrer"
                                crossOrigin="anonymous"
                                onError={() => markFailed(activeUrl)}
                              />
                            ) : (
                              <ShoppingCart className="w-16 h-16 text-primary/50" />
                            )}
                          </div>
                          {images.length > 1 && (
                            <div className="px-2 py-2 border-t border-black/10 bg-white/60">
                              <div className="flex items-center gap-1 mb-2">
                                <Button
                                  variant="outline"
                                  size="icon"
                                  className="h-6 w-6"
                                  onClick={() => setActiveImage(product.id, activeIdx === 0 ? images.length - 1 : activeIdx - 1)}
                                >
                                  <ChevronLeft className="w-3 h-3" />
                                </Button>
                                <Button
                                  variant="outline"
                                  size="icon"
                                  className="h-6 w-6"
                                  onClick={() => setActiveImage(product.id, activeIdx === images.length - 1 ? 0 : activeIdx + 1)}
                                >
                                  <ChevronRight className="w-3 h-3" />
                                </Button>
                                <span className="text-[10px] text-black/50 ml-auto">{activeIdx + 1}/{images.length}</span>
                              </div>
                              <div className="flex gap-1 overflow-x-auto">
                                {images.map((url, idx) => (
                                  <button
                                    key={`${product.id}-${idx}`}
                                    onClick={() => setActiveImage(product.id, idx)}
                                    className={`w-10 h-10 rounded overflow-hidden border flex-shrink-0 bg-black/5 flex items-center justify-center ${idx === activeIdx ? 'border-primary' : 'border-black/10'}`}
                                  >
                                    {failedImages.has(url) ? (
                                      <ShoppingCart className="w-4 h-4 text-primary/40" />
                                    ) : (
                                      <img
                                        src={url}
                                        alt={`${product.name} ${idx + 1}`}
                                        className="h-full w-full object-cover"
                                        referrerPolicy="no-referrer"
                                        crossOrigin="anonymous"
                                        onError={() => markFailed(url)}
                                      />
                                    )}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                  <div className="p-6 flex-1 flex flex-col">
                    <div className="flex items-start justify-between mb-2">
                      <h3 className="text-xl flex-1">{product.name}</h3>
                      {!product.in_stock && (
                        <span className="text-xs px-2 py-1 bg-black/5 border border-black/10 rounded">Out of Stock</span>
                      )}
                    </div>
                    <p className="text-sm text-primary mb-3">{product.category_name ?? 'Uncategorized'}</p>
                    <p className="text-black/60 mb-4 flex-1">{product.description}</p>
                    <div className="flex items-center justify-between mt-auto">
                      <div className="flex items-center gap-2">
                        <span className="text-2xl">{product.has_variants && product.variant_start_price != null ? 'From ' : ''}
                          {formatStoreAmount(product.variant_start_price ?? product.discounted_price ?? product.price, result?.catalog.currency)}
                        </span>
                        {!product.has_variants && product.original_price != null && Number(product.original_price) > Number(product.discounted_price ?? product.price) && (
                          <span className="text-sm text-black/40 line-through">{formatStoreAmount(product.original_price, result?.catalog.currency)}</span>
                        )}
                      </div>
                      <Button asChild><Link to={`/store/product/${product.id}`}>View Details</Link></Button>
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
            ))}
          </div>

          {!error && catalog?.items.length === 0 && (
            <p className="text-center text-black/60 py-12">
              {catalog.total ? 'This page is empty. Choose another page.' : 'No products match your search and filters.'}
            </p>
          )}
          {catalog && !error && (pageCount > 1 || catalog.page > 1) && <nav aria-label="Product pages"
            className="mt-8 flex flex-wrap items-center justify-center gap-3 text-sm">
            {catalog.page > 1 && <Button asChild variant="outline">
              <Link to={pageLink(Math.min(catalog.page - 1, pageCount))}>Previous page</Link>
            </Button>}
            <span>Page {catalog.page} of {pageCount}</span>
            {catalog.page < pageCount && <Button asChild variant="outline">
              <Link to={pageLink(catalog.page + 1)}>Next page</Link>
            </Button>}
          </nav>}
          {!query && <RecentlyViewedProducts />}
        </motion.div>
      </div>
    </div>
  );
}
