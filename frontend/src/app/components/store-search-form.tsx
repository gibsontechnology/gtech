import { useEffect, useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';

export type CategoryFacet = { id: string; name: string; count: number };
type Suggestion = { id: string; name: string };

export function StoreSearchForm({ query, categories, onSearch, fixedCategory }: {
  query: string; categories: CategoryFacet[]; onSearch: (params: URLSearchParams) => void; fixedCategory?: string;
}) {
  const applied = new URLSearchParams(query);
  const [search, setSearch] = useState(applied.get('q') ?? '');
  const [category, setCategory] = useState(applied.get('category') ?? 'all');
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<{ term: string; items: Suggestion[] }>();
  const [priceError, setPriceError] = useState('');
  const term = search.trim().replace(/\s+/g, ' ');
  const options = focused && suggestions?.term === term ? suggestions.items : [];
  const selectedCategoryMissing = category !== 'all' && !categories.some(({ id }) => id === category);

  useEffect(() => {
    if (!focused || term.length < 2) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: term });
      api.get<Suggestion[]>(`/ecommerce/products/suggestions?${params}`)
        .then((items) => { if (active) setSuggestions({ term, items }); })
        .catch(() => { if (active) setSuggestions(undefined); });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [term, focused]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const bounds = ['min_price', 'max_price'].map((name) => String(data.get(name) ?? '').trim());
    if (bounds.some((value) => value && !/^\d{1,8}(?:\.\d{1,2})?$/.test(value))) {
      setPriceError('Use prices with up to two decimal places.');
      return;
    }
    if (bounds[1] && Number(bounds[0]) > Number(bounds[1])) {
      setPriceError('Maximum price must be at least the minimum price.');
      return;
    }
    const next = new URLSearchParams();
    for (const [key, raw] of data.entries()) {
      const value = key === 'q' ? term : String(raw).trim();
      const isDefault = (key === 'category' || key === 'availability') && value === 'all' ||
        key === 'sort' && value === 'relevance';
      if (value && !isDefault) next.set(key, value);
    }
    setFocused(false);
    setPriceError('');
    onSearch(next);
  }

  return <form role="search" aria-label="Store catalog" onSubmit={apply} className="mb-6 space-y-4 rounded-xl border bg-white p-4 sm:p-5">
    <div className="relative" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }} onKeyDown={(event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.currentTarget.querySelector('input')?.focus();
      setFocused(false);
    }}>
      <label className="block text-sm font-medium" htmlFor="store-query">Search products</label>
      <div className="relative mt-1">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-black/50" />
        <Input id="store-query" name="q" type="search" value={search} autoComplete="off" maxLength={120}
          placeholder="Product name, SKU or description" className="pl-9"
          onFocus={() => setFocused(true)} onChange={(event) => { setSearch(event.target.value); setFocused(true); }} />
      </div>
      {!!options.length && <ul aria-label="Product suggestions" className="absolute inset-x-0 top-full z-10 mt-1 rounded-md border bg-white p-1 shadow-lg">
        {options.map((suggestion) => <li key={suggestion.id}>
          <Link to={`/store/product/${suggestion.id}`} className="block rounded px-3 py-2 text-sm hover:bg-black/5 focus-visible:bg-black/5">
            {suggestion.name}
          </Link>
        </li>)}
      </ul>}
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {!fixedCategory && <label className="text-sm">Category
        <select name="category" value={category} onChange={(event) => setCategory(event.target.value)}
          className="mt-1 block h-9 w-full rounded-md border bg-white px-2">
          <option value="all">All categories</option>
          {selectedCategoryMissing && <option value={category}>{category === 'uncategorized' ? 'Uncategorized' : 'Selected category'}</option>}
          {categories.map(({ id, name, count }) => <option key={id} value={id}>{name} ({count})</option>)}
        </select>
      </label>}
      <label className="text-sm">Availability
        <select name="availability" defaultValue={applied.get('availability') ?? 'all'} className="mt-1 block h-9 w-full rounded-md border bg-white px-2">
          <option value="all">All availability</option>
          <option value="in_stock">In stock</option>
          <option value="out_of_stock">Out of stock</option>
        </select>
      </label>
      <label className="text-sm">Minimum price
        <Input name="min_price" inputMode="decimal" maxLength={11} placeholder="Any"
          defaultValue={applied.get('min_price') ?? ''} className="mt-1" />
      </label>
      <label className="text-sm">Maximum price
        <Input name="max_price" inputMode="decimal" maxLength={11} placeholder="Any"
          defaultValue={applied.get('max_price') ?? ''} className="mt-1" />
      </label>
      <label className="text-sm">Sort by
        <select name="sort" defaultValue={applied.get('sort') ?? 'relevance'} className="mt-1 block h-9 w-full rounded-md border bg-white px-2">
          <option value="relevance">Relevance</option>
          <option value="newest">Newest</option>
          <option value="price_asc">Lowest price</option>
          <option value="price_desc">Highest price</option>
        </select>
      </label>
    </div>
    {priceError && <p role="alert" className="text-sm text-destructive">{priceError}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit">Search store</Button>
      {(query || search) && <Button type="button" variant="outline" onClick={(event) => {
        event.currentTarget.form?.reset();
        setSearch('');
        setCategory('all');
        setSuggestions(undefined);
        setFocused(false);
        setPriceError('');
        onSearch(new URLSearchParams());
      }}>Clear filters</Button>}
    </div>
  </form>;
}
