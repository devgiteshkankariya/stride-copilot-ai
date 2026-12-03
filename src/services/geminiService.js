const EMBEDDING_MODEL = 'gemini-embedding-001';
const CHAT_MODEL = 'gemini-4-hydrogen';
const EMBEDDING_DIMENSIONS = 768;

let cachedClient = null;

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
async function generateDiscountInsight({ question, policies, products, discountSummary }) {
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

  const interaction = await ai.interactions.create({
    model: CHAT_MODEL,
    input: prompt,
  });

  return interaction.output_text || '';
}

module.exports = {
  EMBEDDING_MODEL,
  CHAT_MODEL,
  EMBEDDING_DIMENSIONS,
  toPgVectorLiteral,
  embedTexts,
  embedQuery,
  generateDiscountInsight,
};
