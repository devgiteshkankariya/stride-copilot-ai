const { query } = require('../config/db');
const {
  ingestPolicies,
  embedMissingProducts,
  getVectorStatus,
  startBackgroundEmbeddingJob,
  stopBackgroundEmbeddingJob,
  hybridSearch,
  getDiscountBenchmarks,
} = require('../services/vectorService');
const { generateDiscountInsight } = require('../services/geminiService');

let policyIngestInFlight = null;
let productEmbedInFlight = null;

/**
 * Return current vector embedding progress across policies, products, and discount history.
 */
async function vectorStatus(req, res, next) {
  try {
    const status = await getVectorStatus();
    return res.json(status);
  } catch (err) {
    return next(err);
  }
}

/**
 * Ingest and embed all Markdown files in docs/policies/ into policy_chunks.
 */
async function triggerPolicyIngestion(req, res, next) {
  if (policyIngestInFlight) {
    return res.status(409).json({
      error: 'Conflict',
      message: 'Policy ingestion is already running.',
    });
  }

  policyIngestInFlight = ingestPolicies();
  try {
    const result = await policyIngestInFlight;
    return res.status(200).json({
      message: 'Policies ingested and embedded successfully.',
      ...result,
    });
  } catch (err) {
    return next(err);
  } finally {
    policyIngestInFlight = null;
  }
}

/**
 * Embed a batch of unembedded products (WHERE embedding IS NULL) via Gemini embeddings.
 */
async function triggerProductEmbedding(req, res, next) {
  if (productEmbedInFlight) {
    return res.status(409).json({
      error: 'Conflict',
      message: 'Product embedding batch is already running.',
    });
  }

  const rawLimit = req.query.limit ?? (req.body && req.body.limit);
  let limit = 50;
  if (rawLimit !== undefined) {
    const parsed = Number.parseInt(String(rawLimit), 10);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return res.status(400).json({ error: '"limit" must be a positive integer (1 to 500).' });
    }
    limit = Math.min(parsed, 500);
  }

  productEmbedInFlight = embedMissingProducts({ limit });
  try {
    const result = await productEmbedInFlight;
    return res.status(200).json({
      message:
        result.products.pending_products === 0
          ? 'All products are embedded.'
          : `Embedded ${result.embeddedNow} products. ${result.products.pending_products} remaining.`,
      ...result,
    });
  } catch (err) {
    return next(err);
  } finally {
    productEmbedInFlight = null;
  }
}

/**
 * Hybrid semantic + keyword search across embedded footwear products and policy rules.
 */
async function searchVectors(req, res, next) {
  try {
    const body = req.body || {};
    const queryText = typeof body.query === 'string' ? body.query.trim() : '';
    if (!queryText) {
      return res.status(400).json({ error: '"query" must be a non-empty string.' });
    }

    const limit = body.limit !== undefined ? Math.min(Math.max(1, Number(body.limit) || 10), 50) : 10;
    const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : undefined;
    const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : undefined;
    const maxPrice = body.maxPrice !== undefined ? Number(body.maxPrice) : undefined;
    const minStock = body.minStock !== undefined ? Number(body.minStock) : undefined;
    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;

    if (maxPrice !== undefined && (!Number.isFinite(maxPrice) || maxPrice < 0)) {
      return res.status(400).json({ error: '"maxPrice" must be a non-negative number.' });
    }
    if (minStock !== undefined && (!Number.isFinite(minStock) || minStock < 0)) {
      return res.status(400).json({ error: '"minStock" must be a non-negative number.' });
    }

    const results = await hybridSearch({
      queryText,
      limit,
      category,
      brand,
      maxPrice,
      minStock,
    });

    return res.json({
      query: queryText,
      ...results,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * AI Product Manager Discount Copilot backed by pgvector RAG + historical festival benchmarks.
 */
async function discountInsight(req, res, next) {
  try {
    const body = req.body || {};
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) {
      return res.status(400).json({ error: '"question" must be a non-empty string.' });
    }

    const limit = body.limit !== undefined ? Math.min(Math.max(1, Number(body.limit) || 8), 25) : 8;
    const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : undefined;
    const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : undefined;
    const eventType = typeof body.eventType === 'string' && body.eventType.trim() ? body.eventType.trim() : undefined;
    const maxPrice = body.maxPrice !== undefined ? Number(body.maxPrice) : undefined;
    const minStock = body.minStock !== undefined ? Number(body.minStock) : undefined;
    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;

    const t0 = Date.now();
    let { products, policies } = await hybridSearch({
      queryText: question,
      limit,
      category,
      brand,
      maxPrice,
      minStock,
    });
    const tSearch = Date.now();

    // If products have not been embedded yet, fall back to SQL filtering for slow movers / category matches.
    if (products.length === 0) {
      const fallbackParams = [];
      const conditions = ['stock_quantity > 0'];
      if (category) {
        fallbackParams.push(category);
        conditions.push(`LOWER(category) = LOWER($${fallbackParams.length})`);
      }
      if (brand) {
        fallbackParams.push(brand);
        conditions.push(`LOWER(brand) = LOWER($${fallbackParams.length})`);
      }
      if (maxPrice !== undefined) {
        fallbackParams.push(maxPrice);
        conditions.push(`price_inr <= $${fallbackParams.length}`);
      }
      if (minStock !== undefined) {
        fallbackParams.push(minStock);
        conditions.push(`stock_quantity >= $${fallbackParams.length}`);
      }
      fallbackParams.push(limit);
      const fallbackRes = await query(
        `SELECT
           id, sku, name, brand, category, price_inr, mrp_inr, cost_inr,
           current_discount_pct, min_margin_pct, stock_quantity, units_sold_30d,
           available_sizes, weight_grams, colorway, release_date, description
         FROM products
         WHERE ${conditions.join(' AND ')}
         ORDER BY stock_quantity DESC, units_sold_30d ASC
         LIMIT $${fallbackParams.length};`,
        fallbackParams
      );
      products = fallbackRes.rows;
    }

    const productIds = products.map((p) => p.id);
    let historicalBenchmarks = await getDiscountBenchmarks({
      productIds,
      category,
      eventType,
    });

    if (historicalBenchmarks.length === 0 && productIds.length > 0) {
      historicalBenchmarks = await getDiscountBenchmarks({ category, eventType });
    }
    const tBench = Date.now();

    const insightResult = await generateDiscountInsight({
      question,
      policies,
      products,
      discountSummary: historicalBenchmarks,
      model,
    });
    const tEnd = Date.now();

    console.log(
      `[Copilot] search=${tSearch - t0}ms benchmarks=${tBench - tSearch}ms gemini=${tEnd - tBench}ms total=${tEnd - t0}ms`
    );

    const recommendation =
      typeof insightResult === 'string' ? insightResult : insightResult.text;
    const modelUsed =
      typeof insightResult === 'string' ? undefined : insightResult.modelUsed;

    return res.json({
      question,
      modelUsed,
      recommendation,
      matchedProducts: products,
      matchedPolicies: policies,
      historicalBenchmarks,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Start a rate-limited background job to embed pending products (~75 items/min).
 */
async function startEmbeddingJob(req, res, next) {
  try {
    if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
      return res.status(503).json({ error: 'GEMINI_API_KEY environment variable is not configured.' });
    }
    const { started, job } = startBackgroundEmbeddingJob();
    if (!started) {
      return res.status(409).json({
        error: 'Conflict',
        message: 'Background product embedding job is already running.',
        job,
      });
    }
    return res.status(202).json({
      message: 'Background product embedding job started (paced at ~75 products/min for Gemini Free Tier). Poll GET /api/vectors/status for progress.',
      job,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Stop the running background product embedding job.
 */
async function stopEmbeddingJob(req, res) {
  const { stopped, job } = stopBackgroundEmbeddingJob();
  return res.status(200).json({
    message: stopped
      ? 'Stop requested; background job will halt after the current batch.'
      : 'No background embedding job is currently running.',
    job,
  });
}

module.exports = {
  vectorStatus,
  triggerPolicyIngestion,
  triggerProductEmbedding,
  startEmbeddingJob,
  stopEmbeddingJob,
  searchVectors,
  discountInsight,
};
