import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { Store } from '../app/pages/store';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn() } }));
const category = '11111111-1111-4111-8111-111111111111';
const product = { id: 'book', name: 'Field Guide', description: 'Reference book', price: 25, in_stock: true, category_name: 'Books' };
const result = { items: [product], total: 20, page: 1, page_size: 18, categories: [{ id: category, name: 'Books', count: 20 }] };

function Location() {
  const { search } = useLocation();
  return <output aria-label="URL filters">{search}</output>;
}

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockImplementation(async (path) => {
    if (path.includes('/suggestions?')) return [{ id: 'book', name: 'Field Guide suggestion' }];
    if (path === '/ecommerce/categories') return [{ id: category, name: 'Books', slug: 'books' }];
    if (path === '/ecommerce/categories/slug/books') return { id: category, name: 'Books', slug: 'books', description: 'Study resources and guides.' };
    return {
      ...result, page: Number(new URL(path, 'https://example.test').searchParams.get('page') ?? 1),
    };
  });
});

it('shows suggestions and sends URL-backed search, filters, sorting and page changes to the server', async () => {
  render(<MemoryRouter initialEntries={['/store']}><Store /><Location /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Field Guide' });
  const query = screen.getByRole('searchbox', { name: 'Search products' });
  fireEvent.change(query, { target: { value: 'field' } });
  expect(await screen.findByRole('link', { name: 'Field Guide suggestion' })).toHaveAttribute('href', '/store/product/book');
  fireEvent.keyDown(query, { key: 'Escape' });
  expect(screen.queryByRole('link', { name: 'Field Guide suggestion' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: category } });
  fireEvent.change(screen.getByLabelText('Availability'), { target: { value: 'in_stock' } });
  fireEvent.change(screen.getByLabelText('Maximum price'), { target: { value: '35.00' } });
  fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'price_asc' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search store' }));
  const url = '?q=field&category=' + category + '&availability=in_stock&max_price=35.00&sort=price_asc';
  expect(screen.getByLabelText('URL filters')).toHaveTextContent(url);
  const next = await screen.findByRole('link', { name: 'Next page' });
  fireEvent.click(next);
  expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith('/ecommerce/products/search' + url + '&page=2');
});

it('reports invalid prices and keeps the shopper on the current results', async () => {
  render(<MemoryRouter initialEntries={['/store']}><Store /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Field Guide' });
  fireEvent.change(screen.getByLabelText('Minimum price'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Maximum price'), { target: { value: '10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search store' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Maximum price must be at least the minimum price.');
  expect(vi.mocked(api.get).mock.calls.filter(([path]) => path.includes('/products/search'))).toHaveLength(1);
});

it('loads a shareable category page and keeps pagination scoped to the category', async () => {
  render(<MemoryRouter initialEntries={['/store/category/books']}><Routes>
    <Route path="/store/category/:categorySlug" element={<Store />} />
  </Routes></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Books' })).toBeInTheDocument();
  expect(screen.getByText('Study resources and guides.')).toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'Field Guide' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Next page' }));
  expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith(`/ecommerce/products/search?page=2&category=${category}`);
});
