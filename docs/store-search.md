# Store search and filters

Use **Search products** to find products by name, description, product SKU,
or active variant SKU. Search ranks SKU and name prefixes above description
matches. Suggestions appear after two characters and link directly to the
product page. Full-text search uses English stemming.

Apply a category, availability, or price range and sort by relevance,
newest, lowest price, or highest price. Search, filters, and page number
are kept in the URL so a results page can be bookmarked or shared.
Category counts reflect the current text, price, and availability
filters across the full catalog.

The price filter uses the displayed starting price for variants, or the
sale or regular price for a single-SKU product. Availability reflects
whether any active variant has stock for a product that uses variants.
Each result represents one product and opens its option selector.

## API

Both endpoints are public and use the `/api/v1/ecommerce` prefix.

| Endpoint | Parameters and response |
| --- | --- |
| `GET /products/search` | Optional `q`, `category` (UUID, `uncategorized`, or `all`), `availability` (`in_stock`, `out_of_stock`, or `all`), decimal `min_price` and `max_price`, `sort` (`relevance`, `newest`, `price_asc`, or `price_desc`), `page`, and `page_size` (1–50). Returns `items`, `total`, `categories`, `page`, and `page_size`. |
| `GET /products/suggestions` | `q` with 2–120 characters. Returns up to six product IDs and names. |

Migration `0050_store_catalog_search.sql` adds PostgreSQL text-search and
prefix indexes. The existing `GET /products` endpoint keeps its array
response for existing clients.
