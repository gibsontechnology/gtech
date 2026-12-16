# Store variants and shipping

## Product options

In **Admin → Products → Product variants**, select a product and add an
option name, SKU, available units, and an optional price override. A blank
price uses the product's current sale price or regular price. Variant SKUs
are unique across variants, regardless of case. Existing single-SKU
products keep their own price and stock.

Once a product has variants, the shopper chooses an active option before
adding it to the cart. A saved cart line without a required option must be
replaced with a selectable option. Set a variant inactive to stop selling
it. If checkout or cancellation has changed available units since you
opened the editor, reload the variants to see the current count before
saving. Each order stores the product name, option, SKU, and unit price
used at purchase. Cancellation restores reserved units to the original
variant, including an inactive one.

## Delivery zones and rates

In **Admin → Orders → Shipping zones and rates**, add a service and flat
rate for a country or for a city within a country. Leave the city blank
for a country-wide rate. If the city has active rates, checkout lists
those options. For other cities it lists the active country-wide rates.
Use the configured country name at checkout. The store also accepts
`LR` for Liberia. Destination matching ignores case and extra spaces.

Before the first rate is saved, checkout continues without a separate
delivery charge. After the first rate is saved, only configured
destinations with at least one active rate can check out. Enter a rate of
zero for a free delivery service. Billing sends the selected service and
its quoted amount. Checkout rechecks the rate and adds it to the order
total. Tax continues to apply to merchandise. Changes to rates after
purchase leave previous orders and their charges intact.

## API

Routes use the `/api/v1/ecommerce` prefix.

| Method and path | Request and response |
| --- | --- |
| `GET /products/{id}` | Product, whether it requires a selection, and active variant options. |
| `GET /admin/products` | Staff inventory list, including inactive products. Accepts `skip` and `limit`. |
| `GET /admin/products/{id}/variants` | Staff list, including inactive options and current revisions. |
| `POST /admin/products/{id}/variants` | Creates a variant from `title`, `sku`, nullable `price`, `stock_quantity`, and `is_active`. |
| `PUT /admin/products/{id}/variants/{variantId}` | Updates the variant from the same fields plus its `revision`. A stale revision returns HTTP 409. |
| `POST /cart` | Accepts `product_id`, `quantity`, and `variant_id` when the product uses variants. |
| `GET /shipping/options` | Accepts `country` and `city`. Returns `configured` and eligible rates. |
| `GET /admin/shipping/rates` | Lists all rates for staff. |
| `POST /admin/shipping/rates`, `PUT /admin/shipping/rates/{id}` | Saves `country`, optional `city`, `service`, `amount`, and `is_active`. |
| `POST /orders/checkout` | Accepts `shipping_selection: { rate_id, amount }` when shipping is configured. A stale or unavailable quote returns HTTP 409. |

Migration `0047_store_variants_and_shipping.sql` adds the schema and
keeps earlier carts, inventory movements, and order records readable.
