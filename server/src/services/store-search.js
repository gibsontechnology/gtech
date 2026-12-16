import { prisma } from '../lib/prisma.js';

// Keep this expression aligned with the partial GIN index in migration 0050.
const searchDocument = `(
  setweight(to_tsvector('english',COALESCE(p.name,'')), 'A') ||
  setweight(to_tsvector('english',COALESCE(p.description,'')), 'B')
)`;
const variantMatch = `EXISTS (
  SELECT 1 FROM product_variants v WHERE v.product_id=p.id AND v.is_active AND LOWER(v.sku) LIKE LOWER($2) ESCAPE '!'
)`;
const skuMatch = `(LOWER(p.sku) LIKE LOWER($2) ESCAPE '!' OR ${variantMatch})`;
const nameMatch = `LOWER(p.name) LIKE LOWER($2) ESCAPE '!'`;
const prefix = (query) => query.replace(/[!%_]/g, (char) => '!' + char) + '%';

const sortColumns = {
  relevance: 'score DESC, created_at DESC NULLS LAST, id',
  newest: 'created_at DESC NULLS LAST, id',
  price_asc: 'catalog_price ASC, LOWER(name), id',
  price_desc: 'catalog_price DESC, LOWER(name), id',
};

export const publicStock = `CASE WHEN v.has_variants THEN v.in_stock
  ELSE COALESCE(p.in_stock AND p.stock_quantity>0,FALSE) END`;

export const variantSummary = `CROSS JOIN LATERAL (
  SELECT COUNT(*)>0 has_variants,
    MIN(COALESCE(pv.price,p.discounted_price,p.price)) FILTER (WHERE pv.is_active) start_price,
    COALESCE(BOOL_OR(pv.is_active AND pv.stock_quantity>0),FALSE) in_stock
  FROM product_variants pv WHERE pv.product_id=p.id
) v`;

export async function searchStore({ q, category, availability, minPrice, maxPrice, sort, page, pageSize }) {
  const order = sortColumns[sort];
  const [results] = await prisma.$queryRawUnsafe(
    `WITH candidates AS (
       SELECT p.id,p.name,p.description,p.price,p.original_price,p.discounted_price,p.created_at,p.image_url,
         p.image_urls,p.category_id,c.name category_name,
         v.has_variants,v.start_price variant_start_price,
         COALESCE(v.start_price,p.discounted_price,p.price) catalog_price,
         ${publicStock} in_stock,
         CASE WHEN $1::text='' THEN 0
           ELSE CASE WHEN ${skuMatch} THEN 4 ELSE 0 END +
                CASE WHEN ${nameMatch} THEN 2 ELSE 0 END +
                ts_rank(${searchDocument},plainto_tsquery('english',$1)) END score
       FROM products p LEFT JOIN categories c ON c.id=p.category_id
       ${variantSummary}
       WHERE p.is_active AND ($1::text='' OR ${nameMatch} OR ${skuMatch} OR
         ${searchDocument} @@ plainto_tsquery('english',$1))
     ), eligible AS (
       SELECT * FROM candidates
       WHERE ($3::text='all' OR in_stock=($3='in_stock'))
         AND ($4::numeric IS NULL OR catalog_price >= $4)
         AND ($5::numeric IS NULL OR catalog_price <= $5)
     ), filtered AS (
       SELECT * FROM eligible WHERE $6::text='all'
         OR ($6='uncategorized' AND category_id IS NULL) OR category_id::text=$6
     ), facets AS (
       SELECT COALESCE(category_id::text,'uncategorized') id,
         COALESCE(category_name,'Uncategorized') name, COUNT(*)::int count
       FROM eligible GROUP BY category_id,category_name
     ), current_page AS (
       SELECT id,name,description,price,original_price,discounted_price,image_url,image_urls,
         category_id,category_name,has_variants,variant_start_price,in_stock,
         ROW_NUMBER() OVER (ORDER BY ${order}) result_position
       FROM filtered ORDER BY ${order} OFFSET $7 LIMIT $8
     )
     SELECT (SELECT COUNT(*)::int FROM filtered) total,
       COALESCE((SELECT jsonb_agg(to_jsonb(r)-'result_position' ORDER BY result_position) FROM current_page r),'[]'::jsonb) items,
       COALESCE((SELECT jsonb_agg(f ORDER BY LOWER(name),id) FROM facets f),'[]'::jsonb) categories`,
    q, prefix(q), availability, minPrice ?? null, maxPrice ?? null, category, (page - 1) * pageSize, pageSize,
  );
  return { ...results, page, page_size: pageSize };
}

export function suggestStoreProducts(q) {
  return prisma.$queryRawUnsafe(
    `SELECT p.id,p.name
     FROM products p WHERE p.is_active AND (${nameMatch} OR ${skuMatch} OR
       ${searchDocument} @@ plainto_tsquery('english',$1))
     ORDER BY CASE WHEN LOWER(p.sku)=LOWER($1) OR EXISTS (
          SELECT 1 FROM product_variants v WHERE v.product_id=p.id AND v.is_active AND LOWER(v.sku)=LOWER($1)
        ) THEN 0 WHEN ${nameMatch} THEN 1 WHEN ${skuMatch} THEN 2 ELSE 3 END,
        ts_rank(${searchDocument},plainto_tsquery('english',$1)) DESC, LOWER(p.name),p.id
     LIMIT 6`, q, prefix(q),
  );
}
