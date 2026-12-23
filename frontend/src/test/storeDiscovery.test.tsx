import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { RecentlyViewedProducts, RelatedProducts, useRecordProductView } from '../app/components/store-discovery';
import { useAuthStore } from '../app/store/authStore';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
const productId = '22222222-2222-4222-8222-222222222222';
const item = { id: productId, name: 'Shirt', image_url: null, price: '12.00', in_stock: true, has_starting_price: true };

function ProductView() {
  useRecordProductView(productId);
  return null;
}

it('records guest history locally and lets the shopper clear it', async () => {
  localStorage.clear();
  useAuthStore.setState({ user: null, accessToken: null });
  const view = render(<ProductView />);
  view.unmount();
  vi.mocked(api.get).mockResolvedValueOnce([item]);
  render(<MemoryRouter><RecentlyViewedProducts /></MemoryRouter>);
  expect(await screen.findByRole('link', { name: /Shirt/ })).toHaveAttribute('href', '/store/product/' + productId);
  expect(screen.getByText('From $12.00')).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith('/ecommerce/product-summaries?ids=' + productId);
  expect(api.put).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));
  expect(await screen.findByText('Product history cleared.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Shirt/ })).toBeNull();
});

it('links related product cards to their detail pages', async () => {
  vi.mocked(api.get).mockResolvedValueOnce([{ ...item, currency: 'LRD' }]);
  render(<MemoryRouter><RelatedProducts productId="source" /></MemoryRouter>);
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/ecommerce/products/source/related'));
  expect(await screen.findByRole('heading', { name: 'Related products' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Shirt/ })).toHaveAttribute('href', '/store/product/' + productId);
  expect(screen.getByText(/^From LRD\s+12\.00$/)).toBeInTheDocument();
});
