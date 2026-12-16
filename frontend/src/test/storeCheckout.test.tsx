import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { Checkout } from '../app/pages/checkout';
import { api } from '../app/utils/api';

vi.mock('@stripe/stripe-js', () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock('@stripe/react-stripe-js', () => ({
  Elements: ({ children }: { children: React.ReactNode }) => children,
  CardElement: () => null,
  useStripe: () => null,
  useElements: () => null,
}));
vi.mock('../app/store/authStore', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({
    user: { email: 'buyer@example.test' }, isAuthenticated: () => true,
  }),
}));
vi.mock('../app/utils/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

it('requires a delivery quote and shows the shipping-inclusive amount returned by checkout', async () => {
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === '/ecommerce/cart') return {
      items: [{ id: 'item', quantity: 2, variant_title: 'Blue / Large', unit_price: '23.15', available: true,
        product: { name: 'Shirt', price: '20.00' } }],
      subtotal: '46.30', tax: '3.70', total: '50.00',
    };
    if (path === '/ecommerce/shipping/options?country=Liberia&city=Monrovia') return {
      configured: true, rates: [{ id: 'local', service: 'Local delivery', amount: '2.30' }],
    };
    if (path === '/ecommerce/cart/promotion') return {
      subtotal: '46.30', tax: '3.70', discount: '0.00', total: '50.00', promotion: null,
    };
    throw new Error('Unexpected API call');
  });
  vi.mocked(api.post).mockResolvedValue({
    id: 'order', total: '52.30', subtotal: '46.30', tax: '3.70', shipping_amount: '2.30',
    shipping_method: { id: 'local', service: 'Local delivery', amount: '2.30' },
    items: [{ id: 'line', product_name: 'Shirt', variant_title: 'Blue / Large', quantity: 2, total_price: '46.30' }],
  });
  render(<MemoryRouter><Checkout /></MemoryRouter>);
  const next = await screen.findByRole('button', { name: 'Continue to Payment' });
  expect(next).toBeDisabled();
  for (const [label, value] of [['First Name', 'Example'], ['Last Name', 'Buyer'], ['Address', '1 Main Street'], ['City', 'Monrovia']]) {
    fireEvent.change(screen.getByLabelText(new RegExp('^' + label)), { target: { value } });
  }
  await waitFor(() => expect(next).toBeEnabled());
  expect(screen.getByRole('combobox', { name: 'Delivery service' })).toHaveValue('local');
  fireEvent.click(next);
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ecommerce/orders/checkout', expect.objectContaining({
    shipping_address: { country: 'Liberia', city: 'Monrovia', address: '1 Main Street', postal_code: '' },
    shipping_selection: { rate_id: 'local', amount: '2.30' },
  })));
  expect(await screen.findByText('Card Details')).toBeInTheDocument();
  expect(screen.getByText(/Shirt.*Blue \/ Large/)).toBeInTheDocument();
  expect(screen.getByText('$52.30')).toBeInTheDocument();
});

it('applies a coupon, sends its confirmed quote and skips the provider for a zero total', async () => {
  const promotion = { id: 'free', name: 'Free tier', code: 'FREE-100' };
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === '/ecommerce/cart') return {
      items: [{ id: 'item', quantity: 1, unit_price: '10.00', available: true, product: { name: 'Item', price: '10.00' } }],
      subtotal: '10.00', tax: '0.80', total: '10.80',
    };
    if (path.startsWith('/ecommerce/shipping/options')) return { configured: false, rates: [] };
    if (path.endsWith('code=FREE-100')) return { subtotal: '10.00', tax: '0.00', discount: '10.00', total: '0.00', promotion };
    return { subtotal: '10.00', tax: '0.80', discount: '0.00', total: '10.80', promotion: null };
  });
  vi.mocked(api.post).mockClear().mockResolvedValue({
    id: 'order', total: '0.00', subtotal: '10.00', tax: '0.00', payment_status: 'completed',
    discount_amount: '10.00', promotion, shipping_amount: '0.00', shipping_method: null, items: [],
  });
  render(<MemoryRouter><Checkout /></MemoryRouter>);
  const coupon = await screen.findByLabelText('Coupon code');
  fireEvent.change(coupon, { target: { value: 'free-100' } });
  const apply = screen.getByRole('button', { name: 'Apply coupon' });
  await waitFor(() => expect(apply).toBeEnabled());
  fireEvent.click(apply);
  expect(await screen.findByText('Free tier applied')).toBeInTheDocument();
  for (const [label, value] of [['First Name', 'Example'], ['Last Name', 'Buyer'], ['Address', '1 Main Street'], ['City', 'Monrovia']]) {
    fireEvent.change(screen.getByLabelText(new RegExp('^' + label)), { target: { value } });
  }
  const place = await screen.findByRole('button', { name: 'Place order' });
  await waitFor(() => expect(place).toBeEnabled());
  fireEvent.click(place);
  expect(await screen.findByText('Order Confirmed')).toBeInTheDocument();
  expect(api.post).toHaveBeenCalledExactlyOnceWith('/ecommerce/orders/checkout', expect.objectContaining({
    coupon_code: 'FREE-100', expected_pricing: { subtotal: '10.00', discount: '10.00', tax: '0.00', promotion_id: 'free' },
  }));
});
