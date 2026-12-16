import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OrderReturns } from '../app/components/order-returns';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
const data = { status: 'delivered', payment_status: 'completed', can_return: true, remaining: '20.00',
  payment_provider: 'stripe', payment_currency: 'USD', returns: [], refunds: [] };
const items = [{ id: 'item', product_name: 'Shirt', variant_title: 'Blue / Large', quantity: 1 }];

it('submits a customer return for the purchased variant and shows the pending review', async () => {
  vi.mocked(api.get).mockResolvedValueOnce(data);
  vi.mocked(api.post).mockResolvedValueOnce({ ...data, returns: [{
    id: 'return', order_item_id: 'item', quantity: 1, reason: 'Wrong size', status: 'requested',
  }] });
  render(<OrderReturns orderId="order" items={items} />);
  fireEvent.change(await screen.findByRole('combobox', { name: 'Order item' }), { target: { value: 'item' } });
  fireEvent.change(screen.getByLabelText('Return reason'), { target: { value: 'Wrong size' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit return request' }));
  expect(await screen.findByText('requested')).toBeInTheDocument();
  expect(api.post).toHaveBeenCalledWith('/ecommerce/orders/order/returns', expect.objectContaining({
    order_item_id: 'item', quantity: 1, reason: 'Wrong size', request_id: expect.any(String),
  }));
  expect(screen.queryByRole('button', { name: 'Queue refund' })).not.toBeInTheDocument();
});

it('defaults restocking to zero until staff enters a sellable quantity', async () => {
  const entry = { id: 'return', order_item_id: 'item', quantity: 1, reason: 'Wrong size', status: 'approved' };
  vi.mocked(api.get).mockResolvedValueOnce({ ...data, returns: [entry] });
  vi.mocked(api.patch).mockResolvedValueOnce({ ...data, returns: [{ ...entry, status: 'received', restocked_quantity: 0 }] });
  render(<OrderReturns orderId="order" items={items} staff />);
  expect(await screen.findByLabelText('Sellable units to restock')).toHaveValue(0);
  fireEvent.click(screen.getByRole('button', { name: 'Mark received' }));
  expect(await screen.findByText('0 put back in stock')).toBeInTheDocument();
  expect(api.patch).toHaveBeenCalledWith('/admin/orders/order/returns/return', { status: 'received', restock_quantity: 0 });
});
