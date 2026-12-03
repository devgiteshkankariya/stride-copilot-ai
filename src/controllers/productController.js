const { pool, query } = require('../config/db');
const { seedCatalog } = require('../db/seedCatalog');
const { seedPmHistory } = require('../db/seedPmHistory');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_OFFSET = 0;
const MAX_PG_INT = 2147483647;
const BULK_MAX_ITEMS = 2000;
const BULK_BATCH_SIZE = 500;
const COLUMNS_PER_ROW = 16;

const PRODUCT_COLUMNS = `
  id,
  sku,
  name,
  brand,
  category,
  price_inr,
  mrp_inr,
  cost_inr,
  current_discount_pct,
  min_margin_pct,
  stock_quantity,
  units_sold_30d,
  last_sold_at,
  available_sizes,
  weight_grams,
  colorway,
  release_date,
  description,
  created_at
`;

let seedInFlight = null;

/**
 * Validate and normalize a single product payload for insert/upsert.
 * @param {unknown} raw
 * @returns {{ value?: Array, sku?: string, errors: string[] }}
 */
function validateProductPayload(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { errors: ['Product entry must be a JSON object.'] };
  }

  const checkString = (field, maxLen) => {
    const val = raw[field];
    if (typeof val !== 'string' || val.trim().length === 0) {
      errors.push(`"${field}" must be a non-empty string.`);
      return '';
    }
    const trimmed = val.trim();
    if (maxLen && trimmed.length > maxLen) {
      errors.push(`"${field}" must be at most ${maxLen} characters.`);
    }
    return trimmed;
  };

  const checkInt = (field, { min = 0, optional = false, defaultValue = 0 } = {}) => {
    if (optional && raw[field] === undefined) {
      return defaultValue;
    }
    const val = raw[field];
    if (!Number.isInteger(val) || val < min || val > MAX_PG_INT) {
      errors.push(`"${field}" must be an integer >= ${min}.`);
      return 0;
    }
    return val;
  };

  const sku = checkString('sku', 50);
  const name = checkString('name', 150);
  const brand = checkString('brand', 80);
  const category = checkString('category', 50);
  const priceInr = checkInt('price_inr', { min: 1 });
  const mrpInr = checkInt('mrp_inr', { min: 1, optional: true, defaultValue: priceInr || 1 });
  const costInr = checkInt('cost_inr', {
    min: 1,
    optional: true,
    defaultValue: Math.max(1, Math.round((priceInr || 1) * 0.48)),
  });
  const stockQuantity = checkInt('stock_quantity', { min: 0, optional: true, defaultValue: 0 });
  const unitsSold30d = checkInt('units_sold_30d', { min: 0, optional: true, defaultValue: 0 });
  const weightGrams = checkInt('weight_grams', { min: 1 });
  const colorway = checkString('colorway', 80);
  const description = checkString('description');

  let minMarginPct = 25;
  if (raw.min_margin_pct !== undefined) {
    if (typeof raw.min_margin_pct !== 'number' || raw.min_margin_pct < 0 || raw.min_margin_pct > 95) {
      errors.push('"min_margin_pct" must be a number between 0 and 95.');
    } else {
      minMarginPct = Number(raw.min_margin_pct.toFixed(2));
    }
  }

  let currentDiscountPct = 0;
  if (raw.current_discount_pct !== undefined) {
    if (
      typeof raw.current_discount_pct !== 'number' ||
      raw.current_discount_pct < 0 ||
      raw.current_discount_pct > 90
    ) {
      errors.push('"current_discount_pct" must be a number between 0 and 90.');
    } else {
      currentDiscountPct = Number(raw.current_discount_pct.toFixed(2));
    }
  } else if (mrpInr > priceInr) {
    currentDiscountPct = Number((((mrpInr - priceInr) / mrpInr) * 100).toFixed(2));
  }

  let availableSizes = [];
  if (
    !Array.isArray(raw.available_sizes) ||
    raw.available_sizes.length === 0 ||
    !raw.available_sizes.every((s) => Number.isInteger(s) && s >= 1 && s <= 20)
  ) {
    errors.push('"available_sizes" must be a non-empty array of integers between 1 and 20.');
  } else {
    availableSizes = Array.from(new Set(raw.available_sizes)).sort((a, b) => a - b);
  }

  let releaseDate = '';
  if (typeof raw.release_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.release_date.trim())) {
    errors.push('"release_date" must be a valid date string in YYYY-MM-DD format.');
  } else {
    releaseDate = raw.release_date.trim();
    const parsed = new Date(`${releaseDate}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== releaseDate) {
      errors.push('"release_date" is not a valid calendar date.');
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    sku,
    errors: [],
    value: [
      sku,
      name,
      brand,
      category,
      priceInr,
      mrpInr,
      costInr,
      currentDiscountPct,
      minMarginPct,
      stockQuantity,
      unitsSold30d,
      availableSizes,
      weightGrams,
      colorway,
      releaseDate,
      description,
    ],
  };
}

/**
 * Build a batched parameterized INSERT statement for bulk product uploads.
 * @param {Array<Array>} rows
 * @param {'ignore' | 'update'} conflictMode
 */
function buildBulkInsertQuery(rows, conflictMode) {
  const values = [];
  const placeholders = rows.map((row, rowIdx) => {
    const offset = rowIdx * COLUMNS_PER_ROW;
    for (const colVal of row) {
      values.push(colVal);
    }
    const cols = Array.from({ length: COLUMNS_PER_ROW }, (_, i) => `$${offset + i + 1}`);
    return `(${cols.join(', ')})`;
  });

  const conflictClause =
    conflictMode === 'update'
      ? `ON CONFLICT (sku) DO UPDATE SET
           name = EXCLUDED.name,
           brand = EXCLUDED.brand,
           category = EXCLUDED.category,
           price_inr = EXCLUDED.price_inr,
           mrp_inr = EXCLUDED.mrp_inr,
           cost_inr = EXCLUDED.cost_inr,
           current_discount_pct = EXCLUDED.current_discount_pct,
           min_margin_pct = EXCLUDED.min_margin_pct,
           stock_quantity = EXCLUDED.stock_quantity,
           units_sold_30d = EXCLUDED.units_sold_30d,
           available_sizes = EXCLUDED.available_sizes,
           weight_grams = EXCLUDED.weight_grams,
           colorway = EXCLUDED.colorway,
           release_date = EXCLUDED.release_date,
           description = EXCLUDED.description`
      : 'ON CONFLICT (sku) DO NOTHING';

  const sql = `
    INSERT INTO products (
      sku,
      name,
      brand,
      category,
      price_inr,
      mrp_inr,
      cost_inr,
      current_discount_pct,
      min_margin_pct,
      stock_quantity,
      units_sold_30d,
      available_sizes,
      weight_grams,
      colorway,
      release_date,
      description
    )
    VALUES ${placeholders.join(', ')}
    ${conflictClause}
    RETURNING id, sku;
  `;

  return { sql, values };
}

/**
 * Parse an optional non-negative integer query param.
 */
function parseOptionalIntQuery(raw, name, { min = 0 } = {}) {
  if (raw === undefined || String(raw).trim() === '') {
    return { value: undefined };
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    return { error: `Query parameter "${name}" must be an integer >= ${min}.` };
  }
  const num = Number.parseInt(str, 10);
  if (num < min || num > MAX_PG_INT) {
    return { error: `Query parameter "${name}" must be between ${min} and ${MAX_PG_INT}.` };
  }
  return { value: num };
}

/**
 * List footwear products with offset pagination and optional PM filters ordered by id ASC.
 */
async function getAllProducts(req, res, next) {
  try {
    let limit = DEFAULT_LIMIT;
    let offset = DEFAULT_OFFSET;

    if (req.query.limit !== undefined) {
      const rawLimit = String(req.query.limit).trim();
      if (!/^[1-9]\d*$/.test(rawLimit)) {
        return res.status(400).json({ error: 'Query parameter "limit" must be a positive integer.' });
      }
      limit = Math.min(Number.parseInt(rawLimit, 10), MAX_LIMIT);
    }

    if (req.query.offset !== undefined) {
      const parsedOffset = parseOptionalIntQuery(req.query.offset, 'offset', { min: 0 });
      if (parsedOffset.error) {
        return res.status(400).json({ error: parsedOffset.error });
      }
      offset = parsedOffset.value;
    }

    const intFilters = [
      ['minPrice', 'price_inr >=', 0],
      ['maxPrice', 'price_inr <=', 0],
      ['size', '= ANY(available_sizes)', 1],
      ['maxWeight', 'weight_grams <=', 1],
      ['minStock', 'stock_quantity >=', 0],
      ['maxStock', 'stock_quantity <=', 0],
      ['maxUnitsSold30d', 'units_sold_30d <=', 0],
    ];

    const conditions = [];
    const filterParams = [];

    if (typeof req.query.category === 'string' && req.query.category.trim()) {
      filterParams.push(req.query.category.trim());
      conditions.push(`LOWER(category) = LOWER($${filterParams.length})`);
    }

    if (typeof req.query.brand === 'string' && req.query.brand.trim()) {
      filterParams.push(req.query.brand.trim());
      conditions.push(`LOWER(brand) = LOWER($${filterParams.length})`);
    }

    for (const [paramName, sqlOp, min] of intFilters) {
      const parsed = parseOptionalIntQuery(req.query[paramName], paramName, { min });
      if (parsed.error) {
        return res.status(400).json({ error: parsed.error });
      }
      if (parsed.value !== undefined) {
        filterParams.push(parsed.value);
        if (paramName === 'size') {
          conditions.push(`$${filterParams.length} ${sqlOp}`);
        } else {
          conditions.push(`${sqlOp} $${filterParams.length}`);
        }
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limitParamIdx = filterParams.length + 1;
    const offsetParamIdx = filterParams.length + 2;

    const [countResult, dataResult] = await Promise.all([
      query(`SELECT COUNT(*)::INTEGER AS total FROM products ${whereClause};`, filterParams),
      query(
        `SELECT ${PRODUCT_COLUMNS}
         FROM products
         ${whereClause}
         ORDER BY id ASC
         LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx};`,
        [...filterParams, limit, offset]
      ),
    ]);

    return res.json({
      total: countResult.rows[0].total,
      limit,
      offset,
      data: dataResult.rows,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Fetch a single footwear product by its numeric ID.
 */
async function getProductById(req, res, next) {
  try {
    const rawId = String(req.params.id || '').trim();
    if (!/^[1-9]\d*$/.test(rawId)) {
      return res.status(400).json({ error: 'Invalid product ID. Must be a positive integer.' });
    }

    const productId = Number.parseInt(rawId, 10);
    if (!Number.isSafeInteger(productId) || productId > MAX_PG_INT) {
      return res.status(400).json({ error: 'Invalid product ID. Exceeds integer range.' });
    }

    const result = await query(
      `SELECT ${PRODUCT_COLUMNS}
       FROM products
       WHERE id = $1;`,
      [productId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    return res.json(result.rows[0]);
  } catch (err) {
    return next(err);
  }
}

/**
 * Fetch festival, holiday, seasonal & regular discount history for a single product ID.
 */
async function getProductDiscountHistory(req, res, next) {
  try {
    const rawId = String(req.params.id || '').trim();
    if (!/^[1-9]\d*$/.test(rawId)) {
      return res.status(400).json({ error: 'Invalid product ID. Must be a positive integer.' });
    }

    const productId = Number.parseInt(rawId, 10);
    if (!Number.isSafeInteger(productId) || productId > MAX_PG_INT) {
      return res.status(400).json({ error: 'Invalid product ID. Exceeds integer range.' });
    }

    const [productRes, historyRes] = await Promise.all([
      query(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = $1;`, [productId]),
      query(
        `SELECT
           id,
           event_name,
           event_type,
           discount_pct,
           mrp_inr,
           sale_price_inr,
           cost_inr,
           gross_margin_pct,
           units_sold,
           revenue_inr,
           start_date,
           end_date,
           notes
         FROM discount_history
         WHERE product_id = $1
         ORDER BY start_date DESC;`,
        [productId]
      ),
    ]);

    if (productRes.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    return res.json({
      product: productRes.rows[0],
      discountHistory: historyRes.rows,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Create a single footwear product.
 */
async function createProduct(req, res, next) {
  try {
    const validated = validateProductPayload(req.body);
    if (validated.errors.length > 0) {
      return res.status(400).json({
        error: 'Validation failed',
        details: validated.errors,
      });
    }

    const result = await query(
      `INSERT INTO products (
         sku,
         name,
         brand,
         category,
         price_inr,
         mrp_inr,
         cost_inr,
         current_discount_pct,
         min_margin_pct,
         stock_quantity,
         units_sold_30d,
         available_sizes,
         weight_grams,
         colorway,
         release_date,
         description
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING ${PRODUCT_COLUMNS};`,
      validated.value
    );

    return res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err && err.code === '23505') {
      return res.status(409).json({
        error: 'Conflict',
        message: 'A product with this SKU already exists.',
      });
    }
    return next(err);
  }
}

/**
 * Bulk insert or upsert footwear products in transactional batches of 500.
 * Accepts either `{ products: [...], onConflict?: 'ignore' | 'update' }` or a JSON array `[...]`.
 */
async function bulkUploadProducts(req, res, next) {
  try {
    const items = Array.isArray(req.body) ? req.body : req.body && req.body.products;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        error: 'Validation failed',
        message: 'Request body must be a non-empty array or contain a non-empty "products" array.',
      });
    }

    if (items.length > BULK_MAX_ITEMS) {
      return res.status(400).json({
        error: 'Validation failed',
        message: `Bulk upload is limited to ${BULK_MAX_ITEMS} products per request.`,
      });
    }

    const rawConflictMode =
      (req.query && req.query.onConflict) ||
      (!Array.isArray(req.body) && req.body && req.body.onConflict) ||
      'ignore';

    if (rawConflictMode !== 'ignore' && rawConflictMode !== 'update') {
      return res.status(400).json({
        error: 'Validation failed',
        message: '"onConflict" must be either "ignore" or "update".',
      });
    }

    const validationErrors = [];
    const seenSkus = new Set();
    const validRows = [];

    for (let idx = 0; idx < items.length; idx++) {
      const result = validateProductPayload(items[idx]);
      if (result.errors.length > 0) {
        validationErrors.push({ index: idx, errors: result.errors });
        continue;
      }
      if (seenSkus.has(result.sku)) {
        validationErrors.push({
          index: idx,
          errors: [`Duplicate SKU "${result.sku}" within the same bulk request.`],
        });
        continue;
      }
      seenSkus.add(result.sku);
      validRows.push(result.value);
    }

    if (validationErrors.length > 0) {
      return res.status(400).json({
        error: 'Validation failed',
        totalErrors: validationErrors.length,
        details: validationErrors.slice(0, 25),
      });
    }

    const client = await pool.connect();
    const affectedProducts = [];

    try {
      await client.query('BEGIN');
      for (let i = 0; i < validRows.length; i += BULK_BATCH_SIZE) {
        const batch = validRows.slice(i, i + BULK_BATCH_SIZE);
        const { sql, values } = buildBulkInsertQuery(batch, rawConflictMode);
        const batchResult = await client.query(sql, values);
        affectedProducts.push(...batchResult.rows);
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Ignore rollback errors if no transaction is active.
      }
      throw err;
    } finally {
      client.release();
    }

    return res.status(201).json({
      mode: rawConflictMode,
      requested: items.length,
      processed: affectedProducts.length,
      skipped: items.length - affectedProducts.length,
      products: affectedProducts,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Trigger the idempotent 10,000-row footwear catalog seed over HTTP.
 */
async function seedProductsCatalog(req, res, next) {
  if (seedInFlight) {
    return res.status(409).json({
      error: 'Conflict',
      message: 'Catalog seed is already running.',
    });
  }

  seedInFlight = (async () => {
    const totalProducts = await seedCatalog({ closePool: false });
    const totalDiscountHistory = await seedPmHistory({ closePool: false });
    return { totalProducts, totalDiscountHistory };
  })();

  try {
    const { totalProducts, totalDiscountHistory } = await seedInFlight;
    return res.status(200).json({
      message: 'Catalog and PM discount history seed completed.',
      totalProducts,
      totalDiscountHistory,
    });
  } catch (err) {
    return next(err);
  } finally {
    seedInFlight = null;
  }
}

module.exports = {
  getAllProducts,
  getProductById,
  getProductDiscountHistory,
  createProduct,
  bulkUploadProducts,
  seedProductsCatalog,
};

