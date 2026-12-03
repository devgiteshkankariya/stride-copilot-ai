# stride-copilot-ai

Production-style Node.js (CommonJS) backend for an e-commerce footwear catalog platform, built on Express, PostgreSQL, and `pgvector` to power AI-driven catalog search, policy retrieval, and Product Manager discount & margin insights.

## Tech Stack

- **Runtime**: Node.js (CommonJS)
- **API Framework**: Express 5
- **Database**: PostgreSQL + `pgvector` (AWS RDS-ready SSL toggle via `DB_SSL`)
- **Cloud SDK**: `aws-sdk`

## Project Structure

```text
docs/
└── policies/                 # Footwear festival, margin & clearance policy playbooks (for RAG)
src/
├── config/
│   └── db.js                 # pg.Pool singleton with SSL toggle & idle error handling
├── controllers/
│   └── productController.js  # Catalog CRUD, bulk upload, and HTTP seed handlers
├── db/
│   ├── initDb.js             # Enables pgvector & creates products / discount_history / policy_chunks
│   ├── seedCatalog.js        # Idempotent 10,000-row batched footwear catalog + PM metrics seeder
│   └── seedPmHistory.js      # Festival, holiday, seasonal & regular discount history seeder
├── routes/
│   └── productRoutes.js      # /api/products route definitions
└── server.js                 # Express entrypoint, /api/health, and global error middleware
```

## Getting Started

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment**

   Copy `.env.example` to `.env` and fill in your PostgreSQL connection details:

   ```bash
   cp .env.example .env
   ```

   Set `DB_SSL=true` when connecting to AWS RDS PostgreSQL.

3. **Initialize database schema & `pgvector`**

   ```bash
   npm run db:init
   ```

4. **Seed 10,000 footwear catalog products & PM festival/holiday discount history**

   ```bash
   npm run db:seed
   npm run db:seed:pm
   ```

5. **Start the API server**

   ```bash
   npm start
   ```

## API Docs (Swagger UI)

Once the server is running, open **`http://localhost:3000/api/docs`** (or `http://<YOUR_ECS_HOST>/api/docs`) in your browser to test every endpoint interactively with Swagger UI (`GET /api/docs.json` serves the OpenAPI 3.0 spec).

## API Endpoints

- `GET /api/health` — Checks PostgreSQL connectivity, active `pgvector` extension version, and `products` row count.
- `GET /api/products?limit=20&offset=0` — Paginated product list with PM filters (`category`, `brand`, `minPrice`, `maxPrice`, `size`, `maxWeight`, `minStock`, `maxStock`, `maxUnitsSold30d`).
- `GET /api/products/:id` — Fetch a single footwear product by numeric ID (`400` on invalid ID, `404` if not found).
- `GET /api/products/:id/discount-history` — Fetch historical festival, holiday, seasonal & regular discount performance for a product.
- `POST /api/products` — Create a single footwear product (`201` on success, `400` on validation errors, `409` on duplicate SKU).
- `POST /api/products/bulk` — Bulk insert or upsert up to `2,000` footwear products per request in transactional batches of `500` (`?onConflict=ignore|update`).
- `POST /api/products/seed` — Trigger the idempotent 10,000-row footwear catalog + PM discount history seed over HTTP.
- `GET /api/vectors/status` — Check embedded vs pending vector counts for policies and products.
- `POST /api/vectors/ingest-policies` — One-click chunk & embed `docs/policies/*.md` into `policy_chunks` using Gemini `gemini-embedding-001` (`768` dims).
- `POST /api/vectors/embed-products?limit=100` — One-click batch embedding of unembedded products (`1–500` per call).
- `POST /api/vectors/search` — Hybrid `pgvector` cosine + `ts_rank` search across products and policies.
- `POST /api/copilot/discount-insight` — AI Product Manager Discount Copilot combining `pgvector` RAG + `discount_history` benchmarks + Gemini (`gemini-4-hydrogen`).

