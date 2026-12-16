# Wishlists and saved carts

Sign in and use **Save to wishlist** on a product page. Open **Wishlist**
from the store or cart to revisit and remove saved products. The wishlist
belongs to the signed-in account and supports up to 200 products.

In **Shopping Cart**, give the active cart a name and select **Save current
cart**. A saved cart keeps the selected products, variants, SKUs, and
quantities. An account can keep up to 20 carts with up to 100 distinct
product selections each.

**Restore** merges a saved cart into the active cart using current
catalog prices and stock. If the same product and variant already appears,
the higher of the two quantities is kept when stock allows. Existing
quantities stay in place when a saved quantity is unavailable. The cart
lists skipped selections so the shopper can review them. Restoring keeps
the saved copy available for reuse. Stock is reserved during checkout.

## API

Routes use the `/api/v1/ecommerce` prefix and require authentication.

| Method and path | Behavior |
| --- | --- |
| `GET /wishlist` | Lists the signed-in shopper's saved products. |
| `GET /wishlist/{productId}` | Returns whether the shopper saved the product. |
| `PUT /wishlist/{productId}` | Saves an active product. |
| `DELETE /wishlist/{productId}` | Removes the product from the shopper's wishlist. |
| `GET /saved-carts` | Lists the shopper's saved carts. |
| `POST /saved-carts` | Accepts a client-generated UUID `id` and trimmed `name`. Reusing the same ID and name returns the original snapshot. |
| `POST /saved-carts/{id}/restore` | Returns the current `cart`, the number of lines updated as `restored`, and the `skipped` selections. |
| `DELETE /saved-carts/{id}` | Deletes a saved cart owned by the shopper. |

Migration `0052_store_saved_shopping.sql` adds the account-scoped records.
