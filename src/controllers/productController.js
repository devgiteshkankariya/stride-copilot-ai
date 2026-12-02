const { pool, query } = require('../config/db');
const { seedCatalog } = require('../db/seedCatalog');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_OFFSET = 0;
const MAX_PG_INT = 2147483647;
const BULK_MAX_ITEMS = 2000;
const BULK_BATCH_SIZE = 500;
const COLUMNS_PER_ROW = 11;

const PRODUCT_COLUMNS = `
  id,
  sku,
  name,
  brand,
  category,
  price_inr,
  stock_quantity,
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
  const stockQuantity = checkInt('stock_quantity', { min: 0, optional: true, defaultValue: 0 });
  const weightGrams = checkInt('weight_grams', { min: 1 });
  const colorway = checkString('colorway', 80);
  const description = checkString('description');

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
      stockQuantity,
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
           stock_quantity = EXCLUDED.stock_quantity,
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
      stock_quantity,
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
 * List footwear products with offset pagination ordered by id ASC.
 * Query params:
 *  - limit: positive integer (default 20, capped at 100)
 *  - offset: non-negative integer (default 0)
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
      const rawOffset = String(req.query.offset).trim();
      if (!/^\d+$/.test(rawOffset)) {
        return res.status(400).json({ error: 'Query parameter "offset" must be a non-negative integer.' });
      }
      const parsedOffset = Number.parseInt(rawOffset, 10);
      if (parsedOffset > MAX_PG_INT) {
        return res.status(400).json({ error: 'Query parameter "offset" exceeds maximum allowed range.' });
      }
      offset = parsedOffset;
    }

    const [countResult, dataResult] = await Promise.all([
      query('SELECT COUNT(*)::INTEGER AS total FROM products;'),
      query(
        `SELECT
           id,
           sku,
           name,
           brand,
           category,
           price_inr,
           stock_quantity,
           available_sizes,
           weight_grams,
           colorway,
           release_date,
           description,
           created_at
         FROM products
         ORDER BY id ASC
         LIMIT $1 OFFSET $2;`,
        [limit, offset]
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
         stock_quantity,
         available_sizes,
         weight_grams,
         colorway,
         release_date,
         description
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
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

  seedInFlight = seedCatalog({ closePool: false });
  try {
    const totalProducts = await seedInFlight;
    return res.status(200).json({
      message: 'Catalog seed completed.',
      totalProducts,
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
  createProduct,
  bulkUploadProducts,
  seedProductsCatalog,
};

