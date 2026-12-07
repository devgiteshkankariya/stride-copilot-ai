const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Stride Copilot AI API',
    version: '1.0.0',
    description:
      'E-commerce footwear catalog, festival/holiday discount history, pgvector semantic search, and AI Product Manager Discount Copilot API.',
  },
  servers: [
    {
      url: '/',
      description: 'Current Server',
    },
  ],
  tags: [
    { name: 'Health', description: 'Database & pgvector readiness checks' },
    { name: 'Products', description: 'Footwear catalog CRUD, filtering, bulk upload, and seeding' },
    { name: 'Vectors & Embeddings', description: 'One-click Gemini embedding & pgvector hybrid search' },
    { name: 'PM AI Copilot', description: 'AI discount recommendations grounded in policies & history' },
  ],
  paths: {
    '/api/health': {
      get: {
        tags: ['Health'],
        summary: 'Check PostgreSQL, pgvector extension, and catalog row count',
        responses: {
          200: { description: 'Service healthy and pgvector active' },
          503: { description: 'Database initializing or unavailable' },
        },
      },
    },
    '/api/products': {
      get: {
        tags: ['Products'],
        summary: 'List footwear products with pagination and PM filters',
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, maximum: 100 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
          { name: 'category', in: 'query', schema: { type: 'string', example: 'Trail' } },
          { name: 'brand', in: 'query', schema: { type: 'string', example: 'TerraGrip' } },
          { name: 'minPrice', in: 'query', schema: { type: 'integer', example: 2000 } },
          { name: 'maxPrice', in: 'query', schema: { type: 'integer', example: 8000 } },
          { name: 'size', in: 'query', schema: { type: 'integer', example: 9 } },
          { name: 'maxWeight', in: 'query', schema: { type: 'integer', example: 300 } },
          { name: 'minStock', in: 'query', schema: { type: 'integer', example: 60 } },
          { name: 'maxStock', in: 'query', schema: { type: 'integer', example: 180 } },
          { name: 'maxUnitsSold30d', in: 'query', schema: { type: 'integer', example: 15 } },
        ],
        responses: {
          200: { description: 'Paginated product list' },
          400: { description: 'Invalid filter or pagination parameter' },
        },
      },
      post: {
        tags: ['Products'],
        summary: 'Create a single footwear product',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ProductInput' },
            },
          },
        },
        responses: {
          201: { description: 'Product created' },
          400: { description: 'Validation failed' },
          409: { description: 'Duplicate SKU' },
        },
      },
    },
    '/api/products/{id}': {
      get: {
        tags: ['Products'],
        summary: 'Get a single footwear product by numeric ID',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', example: 1 } },
        ],
        responses: {
          200: { description: 'Product details' },
          400: { description: 'Invalid ID' },
          404: { description: 'Product not found' },
        },
      },
    },
    '/api/products/{id}/discount-history': {
      get: {
        tags: ['Products'],
        summary: 'Get festival, holiday, seasonal & regular discount history for a product',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', example: 1 } },
        ],
        responses: {
          200: { description: 'Product and discount history records' },
          404: { description: 'Product not found' },
        },
      },
    },
    '/api/products/bulk': {
      post: {
        tags: ['Products'],
        summary: 'Bulk insert or upsert up to 2,000 products',
        parameters: [
          {
            name: 'onConflict',
            in: 'query',
            schema: { type: 'string', enum: ['ignore', 'update'], default: 'ignore' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  onConflict: { type: 'string', enum: ['ignore', 'update'], default: 'ignore' },
                  products: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/ProductInput' },
                  },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Bulk upload processed' },
          400: { description: 'Validation failed' },
        },
      },
    },
    '/api/products/seed': {
      post: {
        tags: ['Products'],
        summary: 'Seed 10,000 products, backfill PM metrics, and seed festival/holiday discount history',
        responses: {
          200: { description: 'Catalog and PM discount history seeded' },
          409: { description: 'Seed already running' },
        },
      },
    },
    '/api/vectors/status': {
      get: {
        tags: ['Vectors & Embeddings'],
        summary: 'Check embedded vs pending counts for policies, products, and discount history',
        responses: {
          200: { description: 'Embedding status counts' },
        },
      },
    },
    '/api/vectors/ingest-policies': {
      post: {
        tags: ['Vectors & Embeddings'],
        summary: 'One-click ingest and embed docs/policies/*.md into policy_chunks (768d Gemini vectors)',
        responses: {
          200: { description: 'Policies embedded and stored in pgvector' },
          503: { description: 'GEMINI_API_KEY not configured' },
        },
      },
    },
    '/api/vectors/embed-products': {
      post: {
        tags: ['Vectors & Embeddings'],
        summary: 'Embed a batch of unembedded products (WHERE embedding IS NULL) using Gemini',
        parameters: [
          {
            name: 'limit',
            in: 'query',
            description: 'Number of pending products to embed in this call (default 50, max 500; Free Tier limit is 100/min)',
            schema: { type: 'integer', default: 50, minimum: 1, maximum: 500 },
          },
        ],
        responses: {
          200: { description: 'Batch embedded with remaining count' },
          429: { description: 'Gemini Free Tier quota exceeded' },
          503: { description: 'GEMINI_API_KEY not configured' },
        },
      },
    },
    '/api/vectors/embed-products/job': {
      post: {
        tags: ['Vectors & Embeddings'],
        summary: 'Start background paced embedding job (~75 products/min to respect Gemini Free Tier 100 RPM)',
        responses: {
          202: { description: 'Background embedding job started' },
          409: { description: 'Background job already running' },
          503: { description: 'GEMINI_API_KEY not configured' },
        },
      },
      delete: {
        tags: ['Vectors & Embeddings'],
        summary: 'Stop the running background product embedding job',
        responses: {
          200: { description: 'Stop requested or no job running' },
        },
      },
    },
    '/api/vectors/search': {
      post: {
        tags: ['Vectors & Embeddings'],
        summary: 'Hybrid semantic (pgvector cosine) + keyword (ts_rank) search across products & policies',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['query'],
                properties: {
                  query: { type: 'string', example: 'waterproof monsoon trail running shoes with high stock' },
                  limit: { type: 'integer', default: 10 },
                  category: { type: 'string', example: 'Trail' },
                  brand: { type: 'string' },
                  maxPrice: { type: 'integer', example: 8000 },
                  minStock: { type: 'integer', example: 50 },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Ranked matching products and policies' },
        },
      },
    },
    '/api/copilot/discount-insight': {
      post: {
        tags: ['PM AI Copilot'],
        summary: 'Generate AI discount & margin recommendations for Product Managers',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['question'],
                properties: {
                  question: {
                    type: 'string',
                    example: 'What discount should we run for Diwali Maha Sale on slow-moving Trail shoes without violating margin rules?',
                  },
                  category: { type: 'string', example: 'Trail' },
                  brand: { type: 'string' },
                  eventType: { type: 'string', example: 'Festival' },
                  maxPrice: { type: 'integer' },
                  minStock: { type: 'integer', example: 40 },
                  limit: { type: 'integer', default: 8 },
                  model: {
                    type: 'string',
                    description: 'Optional Gemini chat model override (defaults to gemini-3.5-flash-lite with automatic fallback)',
                    example: 'gemini-3.5-flash-lite',
                  },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Grounded AI discount recommendation with SKUs, policies & history' },
          400: { description: 'Missing question' },
          503: { description: 'GEMINI_API_KEY not configured' },
        },
      },
    },
  },
  components: {
    schemas: {
      ProductInput: {
        type: 'object',
        required: [
          'sku',
          'name',
          'brand',
          'category',
          'price_inr',
          'available_sizes',
          'weight_grams',
          'colorway',
          'release_date',
          'description',
        ],
        properties: {
          sku: { type: 'string', example: 'AS-RUN-2026-99901' },
          name: { type: 'string', example: 'AeroStride PulseGlide Pro' },
          brand: { type: 'string', example: 'AeroStride' },
          category: { type: 'string', example: 'Running' },
          price_inr: { type: 'integer', example: 6999 },
          mrp_inr: { type: 'integer', example: 7999 },
          cost_inr: { type: 'integer', example: 3600 },
          current_discount_pct: { type: 'number', example: 12.5 },
          min_margin_pct: { type: 'number', example: 30 },
          stock_quantity: { type: 'integer', example: 85 },
          units_sold_30d: { type: 'integer', example: 11 },
          available_sizes: { type: 'array', items: { type: 'integer' }, example: [7, 8, 9, 10] },
          weight_grams: { type: 'integer', example: 218 },
          colorway: { type: 'string', example: 'Obsidian Black / Volt Lime' },
          release_date: { type: 'string', format: 'date', example: '2026-03-15' },
          description: {
            type: 'string',
            example: 'Lightweight road trainer built for high-mileage comfort across Indian asphalt.',
          },
        },
      },
    },
  },
};

module.exports = openApiSpec;
