import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SavedCarts } from '../app/components/saved-carts';
import { useCartStore } from '../app/store/cartStore';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

it('restores a saved cart and reports each unavailable variant', async () => {
  const item = { product_id: 'shirt', variant_id: 'blue', product_name: 'Shirt', variant_title: 'Blue', sku: 'BLUE', quantity: 3 };
  const cart = { items: [], subtotal: 0, tax: 0, total: 0 };
  vi.mocked(api.get).mockResolvedValue([{ id: 'saved', name: 'Weekend', items: [item] }]);
  vi.mocked(api.post).mockResolvedValue({ cart, restored: 0, skipped: [item] });
  render(<SavedCarts canSave={false} busy={false} onBusyChange={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Restore Weekend' }));
  expect(await screen.findByText('These selections are unavailable in the requested quantities.')).toBeInTheDocument();
  expect(screen.getAllByText('Shirt · Blue · BLUE × 3')).toHaveLength(2);
  expect(api.post).toHaveBeenCalledWith('/ecommerce/saved-carts/saved/restore', {});
  expect(useCartStore.getState().cart).toEqual(cart);
  useCartStore.getState().clearCart();
});
