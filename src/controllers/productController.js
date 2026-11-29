const { query } = require('../config/db');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_OFFSET = 0;
const MAX_PG_INT = 2147483647;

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

module.exports = {
  getAllProducts,
  getProductById,
};

