const fs = require('node:fs');
const path = require('node:path');
const { pool, query } = require('../config/db');
const {
  embedTexts,
  embedQuery,
  toPgVectorLiteral,
} = require('./geminiService');

const POLICIES_DIR = path.resolve(__dirname, '../../docs/policies');
const MAX_PRODUCT_EMBED_LIMIT = 500;
const DEFAULT_PRODUCT_EMBED_LIMIT = 50;
const EMBED_SUB_BATCH_SIZE = 20;
const BACKGROUND_BATCH_SIZE = 20;
const BACKGROUND_INTERVAL_MS = 16000;

const backgroundJobState = {
  running: false,
  stopRequested: false,
  processedInJob: 0,
  lastError: null,
  startedAt: null,
  finishedAt: null,
};

let backgroundSleepTimer = null;
let backgroundSleepResolve = null;

function sleepInterruptible(ms) {
  return new Promise((resolve) => {
    backgroundSleepResolve = resolve;
    backgroundSleepTimer = setTimeout(() => {
      backgroundSleepTimer = null;
      backgroundSleepResolve = null;
      resolve();
    }, ms);
  });
}

/**
 * Split a Markdown document into section-aligned chunks (~<= 1200 chars).
 * @param {string} markdown
 * @param {string} sourceFile
 * @returns {Array<{ content: string, metadata: object }>}
 */
function chunkMarkdownDocument(markdown, sourceFile) {
  const sections = markdown.split(/\n(?=##\s+)/g).map((s) => s.trim()).filter(Boolean);
  const chunks = [];
  let chunkIndex = 0;

  for (const section of sections) {
    const firstLine = section.split('\n')[0].replace(/^#+\s*/, '').trim();
    if (section.length <= 1200) {
      chunks.push({
        content: section,
        metadata: {
          source_file: sourceFile,
          section: firstLine,
          chunk_index: chunkIndex++,
        },
      });
      continue;
    }

    const paragraphs = section.split(/\n\n+/);
    let buffer = '';
    for (const para of paragraphs) {
      if (buffer.length > 0 && buffer.length + para.length + 2 > 1200) {
        chunks.push({
          content: buffer.trim(),
          metadata: {
            source_file: sourceFile,
            section: firstLine,
            chunk_index: chunkIndex++,
          },
        });
        buffer = `${firstLine}\n\n${para}`;
      } else {
        buffer = buffer ? `${buffer}\n\n${para}` : para;
      }
    }
    if (buffer.trim().length > 0) {
      chunks.push({
        content: buffer.trim(),
        metadata: {
          source_file: sourceFile,
          section: firstLine,
          chunk_index: chunkIndex++,
        },
      });
    }
  }

  return chunks;
}

/**
 * Build descriptive text for semantic embedding of a footwear product.
 * @param {object} p
 * @returns {string}
 */
function buildProductEmbeddingText(p) {
  return [
    `${p.name} by ${p.brand}.`,
    `Category: ${p.category}. Colorway: ${p.colorway}.`,
    `Selling Price: INR ${p.price_inr}, MRP: INR ${p.mrp_inr || p.price_inr}.`,
    `Weight: ${p.weight_grams}g. Stock: ${p.stock_quantity} units. 30-day sales: ${p.units_sold_30d} units.`,
    `Available UK sizes: ${(p.available_sizes || []).join(', ')}. Released: ${p.release_date}.`,
    p.description,
  ].join(' ');
}

/**
 * Ingest all Markdown policy files from docs/policies/ into policy_chunks with Gemini embeddings.
 */
async function ingestPolicies() {
  if (!fs.existsSync(POLICIES_DIR)) {
    throw new Error(`Policies directory not found at ${POLICIES_DIR}`);
  }

  const files = fs
    .readdirSync(POLICIES_DIR)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .sort();

  if (files.length === 0) {
    throw new Error('No Markdown policy files found in docs/policies/.');
  }

  const allChunks = [];
  for (const fileName of files) {
    const fullPath = path.join(POLICIES_DIR, fileName);
    const markdown = fs.readFileSync(fullPath, 'utf8');
    allChunks.push(...chunkMarkdownDocument(markdown, fileName));
  }

  const texts = allChunks.map((c) => c.content);
  const embeddings = [];
  for (let i = 0; i < texts.length; i += EMBED_SUB_BATCH_SIZE) {
    const slice = texts.slice(i, i + EMBED_SUB_BATCH_SIZE);
    const vectors = await embedTexts(slice, { taskType: 'RETRIEVAL_DOCUMENT' });
    embeddings.push(...vectors);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM policy_chunks WHERE source_file = ANY($1::TEXT[]);', [files]);

    for (let i = 0; i < allChunks.length; i++) {
      const chunk = allChunks[i];
      const vecLiteral = toPgVectorLiteral(embeddings[i]);
      await client.query(
        `INSERT INTO policy_chunks (source_file, content, metadata, search_vector, embedding)
         VALUES ($1, $2, $3::jsonb, to_tsvector('english', $2), $4::vector);`,
        [chunk.metadata.source_file, chunk.content, JSON.stringify(chunk.metadata), vecLiteral]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }

  return {
    filesProcessed: files,
    chunksIngested: allChunks.length,
  };
}

/**
 * Embed up to `limit` unembedded products (WHERE embedding IS NULL) using Gemini embeddings.
 * @param {{ limit?: number }} [options]
 */
async function embedMissingProducts({ limit = DEFAULT_PRODUCT_EMBED_LIMIT } = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || DEFAULT_PRODUCT_EMBED_LIMIT), MAX_PRODUCT_EMBED_LIMIT);

  const selectRes = await query(
    `SELECT
       id,
       sku,
       name,
       brand,
       category,
       price_inr,
       mrp_inr,
       stock_quantity,
       units_sold_30d,
       available_sizes,
       weight_grams,
       colorway,
       release_date::TEXT AS release_date,
       description
     FROM products
     WHERE embedding IS NULL
     ORDER BY id ASC
     LIMIT $1;`,
    [safeLimit]
  );

  const products = selectRes.rows;
  let embeddedCount = 0;

  if (products.length > 0) {
    const client = await pool.connect();
    try {
      for (let i = 0; i < products.length; i += EMBED_SUB_BATCH_SIZE) {
        const subBatch = products.slice(i, i + EMBED_SUB_BATCH_SIZE);
        const texts = subBatch.map(buildProductEmbeddingText);
        const vectors = await embedTexts(texts, { taskType: 'RETRIEVAL_DOCUMENT' });

        await client.query('BEGIN');
        try {
          for (let j = 0; j < subBatch.length; j++) {
            const p = subBatch[j];
            const vecLiteral = toPgVectorLiteral(vectors[j]);
            await client.query(
              `UPDATE products
               SET
                 embedding = $2::vector,
                 search_vector = COALESCE(
                   search_vector,
                   setweight(to_tsvector('english', name || ' ' || brand || ' ' || category || ' ' || colorway), 'A') ||
                   setweight(to_tsvector('english', description), 'B')
                 )
               WHERE id = $1;`,
              [p.id, vecLiteral]
            );
            embeddedCount += 1;
          }
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      }
    } finally {
      client.release();
    }
  }

  const status = await getVectorStatus();
  return {
    embeddedNow: embeddedCount,
    ...status,
  };
}

/**
 * Retrieve counts of embedded vs pending rows across policy_chunks, products, and discount_history.
 */
async function getVectorStatus() {
  const [policyRes, productRes, historyRes] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::INTEGER AS total_chunks,
         COUNT(embedding)::INTEGER AS embedded_chunks
       FROM policy_chunks;`
    ),
    query(
      `SELECT
         COUNT(*)::INTEGER AS total_products,
         COUNT(embedding)::INTEGER AS embedded_products,
         COUNT(*) FILTER (WHERE embedding IS NULL)::INTEGER AS pending_products
       FROM products;`
    ),
    query('SELECT COUNT(*)::INTEGER AS total_discount_history FROM discount_history;'),
  ]);

  return {
    policies: policyRes.rows[0],
    products: productRes.rows[0],
    discountHistory: historyRes.rows[0],
    backgroundJob: {
      running: backgroundJobState.running,
      stopRequested: backgroundJobState.stopRequested,
      processedInJob: backgroundJobState.processedInJob,
      lastError: backgroundJobState.lastError,
      startedAt: backgroundJobState.startedAt,
      finishedAt: backgroundJobState.finishedAt,
    },
  };
}

/**
 * Start a rate-limited background worker (~75 items/min) to embed all pending products.
 */
function startBackgroundEmbeddingJob() {
  if (backgroundJobState.running) {
    return { started: false, job: { ...backgroundJobState } };
  }

  backgroundJobState.running = true;
  backgroundJobState.stopRequested = false;
  backgroundJobState.processedInJob = 0;
  backgroundJobState.lastError = null;
  backgroundJobState.startedAt = new Date().toISOString();
  backgroundJobState.finishedAt = null;

  (async () => {
    try {
      while (!backgroundJobState.stopRequested) {
        const result = await embedMissingProducts({ limit: BACKGROUND_BATCH_SIZE });
        backgroundJobState.processedInJob += result.embeddedNow;

        if (result.products.pending_products === 0 || result.embeddedNow === 0) {
          break;
        }

        if (!backgroundJobState.stopRequested) {
          await sleepInterruptible(BACKGROUND_INTERVAL_MS);
        }
      }
    } catch (err) {
      backgroundJobState.lastError = err.message;
      console.error('Background product embedding job stopped with error:', err.message);
    } finally {
      backgroundJobState.running = false;
      backgroundJobState.finishedAt = new Date().toISOString();
    }
  })();

  return { started: true, job: { ...backgroundJobState } };
}

/**
 * Request the running background embedding job to stop gracefully.
 */
function stopBackgroundEmbeddingJob() {
  if (!backgroundJobState.running) {
    return { stopped: false, job: { ...backgroundJobState } };
  }
  backgroundJobState.stopRequested = true;
  if (backgroundSleepTimer) {
    clearTimeout(backgroundSleepTimer);
    backgroundSleepTimer = null;
  }
  if (backgroundSleepResolve) {
    const resolveFn = backgroundSleepResolve;
    backgroundSleepResolve = null;
    resolveFn();
  }
  return { stopped: true, job: { ...backgroundJobState } };
}

/**
 * Run hybrid semantic (pgvector HNSW) + keyword (ts_rank) search on policy_chunks.
 */
async function searchPolicies({ queryText, queryVector, limit = 4 }) {
  const vecLiteral = toPgVectorLiteral(queryVector);
  const candidateLimit = Math.max(limit * 3, 12);
  const res = await query(
    `WITH candidates AS (
       SELECT
         id,
         source_file,
         content,
         metadata,
         search_vector,
         (embedding <=> $1::vector) AS cosine_dist
       FROM policy_chunks
       WHERE embedding IS NOT NULL
       ORDER BY embedding <=> $1::vector ASC
       LIMIT $3
     )
     SELECT
       id,
       source_file,
       content,
       metadata,
       ROUND(
         (
           0.75 * (1 - cosine_dist) +
           0.25 * LEAST(1.0, COALESCE(ts_rank(search_vector, plainto_tsquery('english', $2)), 0))
         )::NUMERIC,
         4
       ) AS score
     FROM candidates
     ORDER BY score DESC
     LIMIT $4;`,
    [vecLiteral, queryText, candidateLimit, limit]
  );

  return res.rows;
}

/**
 * Run hybrid semantic (pgvector HNSW) + keyword + structured filter search on products.
 */
async function searchProducts({
  queryText,
  queryVector,
  limit = 10,
  category,
  brand,
  maxPrice,
  minStock,
}) {
  const vecLiteral = toPgVectorLiteral(queryVector);
  const params = [vecLiteral, queryText];
  const conditions = ['embedding IS NOT NULL'];

  if (category) {
    params.push(category);
    conditions.push(`LOWER(category) = LOWER($${params.length})`);
  }
  if (brand) {
    params.push(brand);
    conditions.push(`LOWER(brand) = LOWER($${params.length})`);
  }
  if (maxPrice !== undefined) {
    params.push(maxPrice);
    conditions.push(`price_inr <= $${params.length}`);
  }
  if (minStock !== undefined) {
    params.push(minStock);
    conditions.push(`stock_quantity >= $${params.length}`);
  }

  const candidateLimit = Math.min(Math.max(limit * 4, 24), 100);
  params.push(candidateLimit);
  const candidateLimitParam = `$${params.length}`;
  params.push(limit);
  const finalLimitParam = `$${params.length}`;

  const sql = `
    WITH candidates AS (
      SELECT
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
        available_sizes,
        weight_grams,
        colorway,
        release_date,
        description,
        search_vector,
        (embedding <=> $1::vector) AS cosine_dist
      FROM products
      WHERE ${conditions.join(' AND ')}
      ORDER BY embedding <=> $1::vector ASC
      LIMIT ${candidateLimitParam}
    )
    SELECT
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
      available_sizes,
      weight_grams,
      colorway,
      release_date,
      description,
      ROUND(
        (
          0.7 * (1 - cosine_dist) +
          0.3 * LEAST(1.0, COALESCE(ts_rank(search_vector, plainto_tsquery('english', $2)), 0))
        )::NUMERIC,
        4
      ) AS score
    FROM candidates
    ORDER BY score DESC
    LIMIT ${finalLimitParam};
  `;

  const res = await query(sql, params);
  return res.rows;
}

/**
 * Execute hybrid search across both products and policies using a single query embedding.
 */
async function hybridSearch({ queryText, limit = 10, category, brand, maxPrice, minStock }) {
  const queryVector = await embedQuery(queryText);
  const [products, policies] = await Promise.all([
    searchProducts({ queryText, queryVector, limit, category, brand, maxPrice, minStock }),
    searchPolicies({ queryText, queryVector, limit: 4 }),
  ]);

  return { products, policies };
}

/**
 * Fetch aggregated festival/holiday/regular discount benchmarks for matching products or category.
 */
async function getDiscountBenchmarks({ productIds, category, eventType }) {
  const params = [];
  const conditions = [];

  if (Array.isArray(productIds) && productIds.length > 0) {
    params.push(productIds);
    conditions.push(`dh.product_id = ANY($${params.length}::INTEGER[])`);
  }
  if (category) {
    params.push(category);
    conditions.push(`LOWER(p.category) = LOWER($${params.length})`);
  }
  if (eventType) {
    params.push(eventType);
    conditions.push(`LOWER(dh.event_type) = LOWER($${params.length})`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT
      dh.event_name,
      dh.event_type,
      COUNT(*)::INTEGER AS sku_samples,
      ROUND(AVG(dh.discount_pct), 2) AS avg_discount_pct,
      ROUND(AVG(dh.gross_margin_pct), 2) AS avg_gross_margin_pct,
      ROUND(AVG(dh.units_sold), 1) AS avg_units_sold,
      SUM(dh.revenue_inr)::BIGINT AS total_revenue_inr
    FROM discount_history dh
    JOIN products p ON p.id = dh.product_id
    ${whereClause}
    GROUP BY dh.event_name, dh.event_type, dh.start_date
    ORDER BY dh.start_date DESC
    LIMIT 12;
  `;

  const res = await query(sql, params);
  return res.rows;
}

module.exports = {
  chunkMarkdownDocument,
  buildProductEmbeddingText,
  ingestPolicies,
  embedMissingProducts,
  getVectorStatus,
  startBackgroundEmbeddingJob,
  stopBackgroundEmbeddingJob,
  hybridSearch,
  getDiscountBenchmarks,
};
