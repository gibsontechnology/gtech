# Store returns, refunds, and restocking

Customers can expand an order under **Store → Orders → Returns and
refunds** and request a return after delivery or fulfillment. Each
request covers a quantity of one purchased order line, including its
original variant. Open, approved, and received requests count toward
that line's return limit. A rejected request releases its quantity.

In **Admin → Orders → View order activity**, staff with
`manage_ecommerce` can approve or reject a request and mark an approved
return received. Inspect the goods before entering sellable units to
restock. The receipt form starts at zero. A positive count increases the
original product or variant's stock and writes one inventory movement
for the return. Retrying the receipt preserves the recorded result.
Staff can also reach Orders through **Manage orders** in the account menu.

Admins and superadmins can issue a partial refund or the remaining
balance for a paid, delivered or fulfilled order. A refund linked to a
return requires recorded receipt and is limited to its merchandise
value. Unlinked refunds cover order adjustments, including tax or
shipping when applicable. The original order totals remain as charged.
The order becomes refunded once successful refunds cover the full
amount. A refund does not add stock.

Stripe and PayPal refunds use the original payment after validating its
amount and currency. For historical orders, select the currency used by
the provider. Mobile Money refunds are issued externally and recorded by
an admin using the confirmed refund reference. Reusing a reference
cannot record the same refund twice.

The worker retries with the same provider key within a bounded time
window. If the provider returns a refund ID, the worker checks that ID
instead of creating a new refund. A refund awaiting confirmation
continues to reserve its amount. For a refund marked **Needs staff
review**, enter the matching provider refund ID and select **Verify with
provider**. Verification checks the provider's request ID, currency,
amount, and status. This workflow leaves unmatched payments for
reconciliation.

## API

| Method and path | Request and access |
| --- | --- |
| `GET /api/v1/ecommerce/orders/{id}/returns` | Order owner's return and refund summary. |
| `POST /api/v1/ecommerce/orders/{id}/returns` | Order owner. UUID `request_id`, UUID `order_item_id`, positive integer `quantity`, and `reason`. Reuse the same request ID for a retry. |
| `GET /api/v1/admin/orders/{id}/returns` | Staff with `manage_ecommerce` and admins. Includes provider refund references. |
| `PATCH /api/v1/admin/orders/{id}/returns/{returnId}` | Ecommerce staff. Sends `status` of `approved`, `rejected`, or `received`. Receiving also sends an integer `restock_quantity`. |
| `POST /api/v1/admin/orders/{id}/refunds` | Admin only. UUID `request_id`, decimal string `amount`, `reason`, optional UUID `return_id`, and original `currency` where required. Mobile Money requires `manual_reference`. |
| `PATCH /api/v1/admin/orders/{id}/refunds/{refundId}` | Admin only. Sends the provider refund `reference` for a refund awaiting staff review. |

Migration `0049_order_returns_and_refunds.sql` adds the return and refund
records, the restock ledger entry, and the order currency field. Provider
integration was exercised with simulated responses. Live provider
refunds were not initiated during verification.

Provider API references [Stripe refunds](https://docs.stripe.com/api/refunds/create),
[Stripe request idempotency](https://docs.stripe.com/api/idempotent_requests),
and [PayPal refunds](https://developer.paypal.com/api/payments/v2/captures-refund).
