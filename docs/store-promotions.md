# Store promotions

In **Admin → Products → Store promotions**, create a percentage or fixed
merchandise discount. Set a minimum merchandise subtotal, a start and
end date, a total use limit, or a limit per customer as needed. Leave the
code blank for an automatic offer. Use **Active** to pause or resume an
offer. Ecommerce staff can also manage offers from the **Manage orders**
workspace.

Checkout applies the eligible automatic offer that saves the most.
Shoppers can apply one coupon code in its place, or remove it to restore
the automatic offer. Discounts apply to merchandise, including existing
product sale prices. Tax is calculated on discounted merchandise, and
shipping rates are charged separately. If the total is zero, checkout
confirms the order without contacting a payment provider.

Placing an order reserves its promotion use. An unpaid order returns the
use when cancellation, expiration, or payment failure closes the order.
Paid and refunded orders count toward the usage limits. Checkout checks
prices and eligibility again when placing an order. If the quote changed,
refresh pricing and review the new total. Order history keeps the
original promotion and discount. A linked return refund uses the
discounted merchandise amount.

## API

Routes use the `/api/v1/ecommerce` prefix.

| Method and path | Request and access |
| --- | --- |
| `GET /admin/promotions` | Ecommerce staff. Lists promotions with reserved and spent uses. |
| `POST /admin/promotions` and `PUT /admin/promotions/{id}` | Ecommerce staff. Accepts `name`, nullable `code`, `discount_type` (`percent` or `fixed`), `discount_value`, `minimum_subtotal`, nullable ISO timestamps `starts_at` and `ends_at`, nullable integer limits `max_uses` and `max_uses_per_customer`, and `is_active`. |
| `GET /cart/promotion` | Signed-in shopper. Accepts an optional `code`. Returns the promotion, merchandise subtotal, discount, tax, and total before shipping. |
| `POST /orders/checkout` | Signed-in shopper. Accepts optional `coupon_code` and `expected_pricing` with the quoted `subtotal`, `discount`, `tax`, and nullable `promotion_id`. Stale quotes return HTTP 409. |

Migration `0051_store_promotions.sql` adds the promotion settings and
preserves the discounts applied to each order and line item.
