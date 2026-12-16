# Order fulfillment timelines

In **Store → Orders**, expand an order to see its fulfillment milestones
and shipment tracking number. In **Admin → Orders**, choose **View
timeline** on an order. Authorized ecommerce staff can update fulfillment
and mark an order shipped with a tracking number and optional carrier.
The timeline can be refreshed without leaving the order.

The server records placement, payment confirmation, processing, shipment,
delivery, completion, and the reason an unpaid order closed. Each
milestone is saved in the same transaction as its status change. Shipment
events keep a copy of the tracking number and carrier supplied at dispatch.
Retries of the same status change return the saved order and avoid extra
events. Starting fulfillment through either the worker or the admin
workspace queues one confirmation email.

Migration `0048_order_fulfillment_events.sql` adds history for older
orders using their recorded placement, shipment, and delivery times.
Other milestones appear once recorded by the application. An older order
can therefore show its current status alongside a shorter timeline.

## API

| Method and path | Access and response |
| --- | --- |
| `GET /api/v1/ecommerce/orders/{id}/timeline` | Order owner. Returns the current status, tracking details, and chronological events. A missing or other customer’s order returns HTTP 404. |
| `GET /api/v1/admin/orders/{id}/timeline` | Staff with `manage_ecommerce` and admins. Returns the same timeline fields. |
| `PATCH /api/v1/admin/orders/{id}/status` | Staff with `manage_ecommerce` and admins. Accepts `status`, optional `shipping_carrier`, and `tracking_number` when dispatching. Returns the updated order. |

Order timeline responses are private and uncached. Staff identity and
provider references are omitted from the response.
