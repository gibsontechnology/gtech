import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OrderTimeline } from '../app/components/order-timeline';
import { api } from '../app/utils/api';

vi.mock('../app/utils/api', () => ({ api: { get: vi.fn() } }));

it('shows tracking and refreshes the fulfillment milestones in time order', async () => {
  const placed = { id: '1', kind: 'placed', occurred_at: '2026-12-15T07:00:00Z' };
  const shipped = { id: '2', kind: 'shipped', occurred_at: '2026-12-15T09:00:00Z' };
  const delivered = { id: '3', kind: 'delivered', occurred_at: '2026-12-15T11:00:00Z' };
  const timeline = { tracking_number: 'PKG-12345', shipping_carrier: 'Delivery partner', events: [placed, shipped] };
  vi.mocked(api.get).mockResolvedValueOnce(timeline)
    .mockResolvedValueOnce({ ...timeline, events: [placed, shipped, delivered] });
  render(<OrderTimeline path="/ecommerce/orders/order/timeline" />);
  expect(await screen.findByText('PKG-12345')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh timeline' }));
  expect(await screen.findByText('Delivered')).toBeInTheDocument();
  expect(screen.getAllByRole('listitem').map((item) => item.firstElementChild?.textContent))
    .toEqual(['Order placed', 'Shipped', 'Delivered']);
});
