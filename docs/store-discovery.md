# Product discovery

Product pages show up to four related products from the same category or
brand. In-stock products come first, followed by category matches, brand
matches, and newer listings. Prices and stock use the current catalog,
including active variants. The shelf appears when there are eligible matches.

The main **Store** page shows up to eight recently viewed products.
Signed-in history is private to the account and syncs across devices.
Guest history stays in the current browser. Both keep up to 20 distinct
products from the last 30 days. Revisiting a product moves it to the top.
Use **Clear history** to remove the current account or browser history.
Products removed from the public catalog are omitted from both shelves.

## API

Routes use the `/api/v1/ecommerce` prefix.

| Method and path | Access and behavior |
| --- | --- |
| `GET /products/{id}/related` | Public. Returns up to four product summaries. |
| `GET /product-summaries?ids={ids}` | Public. Accepts 1–20 comma-separated product UUIDs and returns up to eight active products in the requested order. |
| `GET /recently-viewed` | Signed-in shopper. Returns up to eight recently viewed products. |
| `PUT /recently-viewed/{id}` | Signed-in shopper. Records or refreshes an active product view. |
| `DELETE /recently-viewed` | Signed-in shopper. Clears the account history. |

Migration `0053_store_product_views.sql` adds the account history table
and recommendation indexes. A daily job removes expired account history.
