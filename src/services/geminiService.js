const EMBEDDING_MODEL = 'gemini-embedding-001';
const CHAT_MODEL = 'gemini-4-hydrogen';
const DEFAULT_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-4-argon', 'gemini-3.1-flash-lite'];
const EMBEDDING_DIMENSIONS = 768;
const MAX_EMBED_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 65000;

let cachedClient = null;

function getChatModelCandidates(preferredModel) {
  const primary = (preferredModel || process.env.GEMINI_CHAT_MODEL || CHAT_MODEL).trim();
  const envFallbacks = process.env.GEMINI_FALLBACK_MODELS
    ? process.env.GEMINI_FALLBACK_MODELS.split(',').map((m) => m.trim()).filter(Boolean)
    : DEFAULT_FALLBACK_MODELS;
  return Array.from(new Set([primary, ...envFallbacks]));
}

function isFallbackEligibleError(err) {
  const status = err && (err.status || err.code);
  if ([404, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  const msg = String((err && err.message) || '');
  return /\b(404|429|500|502|503|504)\b|high demand|unavailable|overloaded|resource_exhausted|quota/i.test(
    msg
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Extract structured quota/retry metadata from a @google/genai error.
 */
function parseGeminiRateLimit(err) {
  const status = err && (err.status || err.code);
  if (status !== 429) {
    return { isRateLimit: false };
  }

  const rawMsg = String((err && err.message) || '');
  const isDailyLimit = /PerDay|Daily/i.test(rawMsg);

  let retryDelayMs = 10000;
  const retryMatch = rawMsg.match(/Please retry in ([\d.]+)s/i);
  if (retryMatch) {
    retryDelayMs = Math.ceil(Number.parseFloat(retryMatch[1]) * 1000) + 1000;
  } else {
    try {
      const parsed = JSON.parse(rawMsg);
      const details = parsed && parsed.error && parsed.error.details;
      if (Array.isArray(details)) {
        const retryInfo = details.find((d) => String(d['@type'] || '').includes('RetryInfo'));
        if (retryInfo && typeof retryInfo.retryDelay === 'string') {
          const sec = Number.parseFloat(retryInfo.retryDelay.replace(/s$/i, ''));
          if (Number.isFinite(sec)) {
            retryDelayMs = Math.ceil(sec * 1000) + 1000;
          }
        }
      }
    } catch (_) {
      // Non-JSON error message; keep default retryDelayMs
    }
  }

  return {
    isRateLimit: true,
    isDailyLimit,
    retryDelayMs: Math.min(Math.max(2000, retryDelayMs), MAX_RETRY_WAIT_MS),
  };
}

/**
 * Lazily initialize and return the GoogleGenAI client.
 */
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    const err = new Error('GEMINI_API_KEY environment variable is not configured.');
    err.status = 503;
    throw err;
  }

  if (!cachedClient) {
    const { GoogleGenAI } = require('@google/genai');
    cachedClient = new GoogleGenAI({ apiKey: apiKey.trim() });
  }

  return cachedClient;
}

/**
 * Convert a numeric embedding array into a pgvector literal string "[v1,v2,...]".
 * @param {number[]} values
 * @returns {string}
 */
function toPgVectorLiteral(values) {
  if (!Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Expected ${EMBEDDING_DIMENSIONS}-dimensional embedding vector, got ${
        Array.isArray(values) ? values.length : typeof values
      }.`
    );
  }
  return `[${values.join(',')}]`;
}

/**
 * Generate 768-dimensional embeddings using Gemini gemini-embedding-001.
 * @param {string[]} texts
 * @param {{ taskType?: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' }} [options]
 * @returns {Promise<number[][]>}
 */
async function embedTexts(texts, { taskType = 'RETRIEVAL_DOCUMENT' } = {}) {
  if (!Array.isArray(texts) || texts.length === 0) {
    return [];
  }

  const ai = getGeminiClient();

  for (let attempt = 0; attempt <= MAX_EMBED_RETRIES; attempt++) {
    try {
      const response = await ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: texts,
        config: {
          outputDimensionality: EMBEDDING_DIMENSIONS,
          taskType,
        },
      });

      if (!response || !Array.isArray(response.embeddings)) {
        throw new Error('Unexpected response format from Gemini embedContent.');
      }

      return response.embeddings.map((item) => item.values);
    } catch (err) {
      const rateLimit = parseGeminiRateLimit(err);
      if (rateLimit.isRateLimit && !rateLimit.isDailyLimit && attempt < MAX_EMBED_RETRIES) {
        console.warn(
          `Gemini embedding rate limit (429). Waiting ${Math.ceil(rateLimit.retryDelayMs / 1000)}s before retry ${attempt + 1}/${MAX_EMBED_RETRIES}...`
        );
        await sleep(rateLimit.retryDelayMs);
        continue;
      }

      if (rateLimit.isRateLimit) {
        const cleanErr = new Error(
          rateLimit.isDailyLimit
            ? 'Gemini Free Tier daily embedding quota exhausted. Try again tomorrow or switch to a paid tier key.'
            : `Gemini Free Tier rate limit exceeded (100 embed requests/min). Retry in ${Math.ceil(rateLimit.retryDelayMs / 1000)}s or use smaller batches (limit=20–50) / the background job endpoint.`
        );
        cleanErr.status = 429;
        throw cleanErr;
      }
      throw err;
    }
  }

  throw new Error('Failed to generate embeddings after retries.');
}

/**
 * Embed a single search query for retrieval against stored vectors.
 * @param {string} queryText
 * @returns {Promise<number[]>}
 */
async function embedQuery(queryText) {
  const [vector] = await embedTexts([queryText], { taskType: 'RETRIEVAL_QUERY' });
  return vector;
}

/**
 * Generate a Product Manager discount recommendation grounded in policies, products, and history.
 * @param {{
 *   question: string,
 *   policies: Array<{ source_file: string, content: string, score: number }>,
 *   products: Array<object>,
 *   discountSummary: Array<object>,
 * }} params
 * @returns {Promise<string>}
 */
async function generateDiscountInsight({ question, policies, products, discountSummary, model: preferredModel }) {
  const ai = getGeminiClient();

  const prompt = [
    'You are the Stride Copilot AI Assistant helping Footwear Product Managers in India decide safe, profitable discounts.',
    'Follow the retrieved company policies strictly (especially gross margin floors, new-launch caps, and low-stock freeze rules).',
    'Cite exact SKUs, MRP/price/cost in INR, 30-day units sold, stock quantity, and historical festival/holiday uplift numbers from the provided context.',
    'Never invent SKUs or numbers that are not in the context.',
    '',
    `### Product Manager Question\n${question}`,
    '',
    `### Relevant Company Policy Rules\n${JSON.stringify(policies, null, 2)}`,
    '',
    `### Matching Footwear Products\n${JSON.stringify(products, null, 2)}`,
    '',
    `### Historical Festival, Holiday & Regular Discount Benchmarks\n${JSON.stringify(discountSummary, null, 2)}`,
    '',
    'Provide a concise, actionable recommendation with:',
    '1. Recommended discount range (%) and target event/timing',
    '2. Top candidate SKUs (with current price, cost, projected discounted price, and projected gross margin %)',
    '3. Policy compliance check (why each SKU passes or is blocked by guardrails)',
  ].join('\n');

  const candidates = getChatModelCandidates(preferredModel);
  let lastErr = null;

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    try {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
      });

      return {
        text: interaction.output_text || '',
        modelUsed: model,
      };
    } catch (err) {
      lastErr = err;
      const hasNext = i < candidates.length - 1;
      if (hasNext && isFallbackEligibleError(err)) {
        console.warn(
          `Gemini model "${model}" failed (${err.message}); falling back to "${candidates[i + 1]}"...`
        );
        continue;
      }
      break;
    }
  }

  const finalErr = new Error(
    `All Gemini chat models unavailable (${candidates.join(', ')}): ${
      (lastErr && lastErr.message) || 'Unknown error'
    }`
  );
  finalErr.status = (lastErr && Number.isInteger(lastErr.status) && lastErr.status) || 503;
  throw finalErr;
}

module.exports = {
  EMBEDDING_MODEL,
  CHAT_MODEL,
  DEFAULT_FALLBACK_MODELS,
  EMBEDDING_DIMENSIONS,
  getChatModelCandidates,
  toPgVectorLiteral,
  embedTexts,
  embedQuery,
  generateDiscountInsight,
};
