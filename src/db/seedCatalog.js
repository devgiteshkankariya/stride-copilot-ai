const { pool } = require('../config/db');

const TOTAL_PRODUCTS = 10000;
const BATCH_SIZE = 500;
const COLUMNS_PER_ROW = 11;

const BRANDS = [
  { name: 'AeroStride', code: 'AS' },
  { name: 'VelocityLab', code: 'VL' },
  { name: 'CrestWalk', code: 'CW' },
  { name: 'UrbanPeak', code: 'UP' },
  { name: 'NitroForm', code: 'NF' },
  { name: 'TerraGrip', code: 'TG' },
];

const CATEGORIES = [
  { name: 'Running', code: 'RUN', minWeight: 145, maxWeight: 295, minPrice: 2499, maxPrice: 16999 },
  { name: 'Trail', code: 'TRL', minWeight: 245, maxWeight: 390, minPrice: 3499, maxPrice: 15999 },
  { name: 'Basketball', code: 'BSK', minWeight: 310, maxWeight: 420, minPrice: 3999, maxPrice: 16499 },
  { name: 'Training', code: 'TRN', minWeight: 220, maxWeight: 340, minPrice: 1999, maxPrice: 11999 },
  { name: 'Lifestyle', code: 'LFS', minWeight: 210, maxWeight: 365, minPrice: 1499, maxPrice: 9999 },
];

const MODEL_FAMILIES = {
  Running: [
    'AirPulse Pro',
    'Carbon Racer',
    'TempoFlow',
    'StrataFly',
    'PaceCore',
    'CloudPace',
    'HyperMile',
    'AeroFoam',
    'Marathon Edge',
    'SwiftLine',
  ],
  Trail: [
    'Summit GTX',
    'RidgeRunner',
    'AlpineShield',
    'CanyonGrip',
    'Monsoon Trail',
    'RockPlate',
    'ForestTrack',
    'CrestTrail',
    'AllTerrain',
    'BoulderPro',
  ],
  Basketball: [
    'CourtSurge',
    'HoopsLock',
    'RimDrive',
    'HoopFlight',
    'DunkVector',
    'PivotMax',
    'AlleyOop',
    'Baseline Pro',
    'Hardwood',
    'SkyJump',
  ],
  Training: [
    'FlexMetcon',
    'GymAnchor',
    'PowerLift',
    'CrossCircuit',
    'KineticBase',
    'CoreGrip',
    'RepForce',
    'BoxJump',
    'AgilX',
    'IronStance',
  ],
  Lifestyle: [
    'UrbanGlide',
    'StreetCraft',
    'MetroLow',
    'CanvasAir',
    'Heritage',
    'DailyWalk',
    'CityLoft',
    'CourtClassic',
    'RetroVibe',
    'KnitEase',
  ],
};

const EDITIONS = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '150',
  '200',
  'Evo',
  'SE',
  'Ultra',
  'Max',
  'Lite',
  'Prime',
  'X',
];

const COLORWAYS = [
  'Obsidian Black / Volt Lime',
  'Arctic White / Cobalt Blue',
  'Crimson Red / Charcoal',
  'Slate Grey / Solar Orange',
  'Midnight Navy / Metallic Silver',
  'Sandstone / Olive Drab',
  'Emerald Teal / Pure White',
  'Graphite / Neon Coral',
  'Ivory Cream / Terracotta',
  'Carbon Black / Gold',
  'Sky Cyan / Deep Indigo',
  'Burgundy / Gum Sole',
  'Ash Grey / Electric Mint',
  'Cobalt / Glacier Blue',
  'Forest Green / Stone',
  'Matte Black / Stealth',
];

const UPPER_TECH = {
  Running: [
    'breathable engineered monofilament mesh upper',
    'ultra-lightweight warp-knit ventilated upper',
    'zoned airflow jacquard mesh with seamless welded overlays',
    'moisture-wicking dual-layer knit upper built for humid Indian roads',
  ],
  Trail: [
    'water-repellent ripstop upper with TPU mudguard',
    'abrasion-resistant ballistic mesh and gusseted tongue',
    'weather-sealed membrane upper with reinforced toe bumper',
    'hydrophobic trail mesh engineered for wet Monsoon paths',
  ],
  Basketball: [
    'multi-directional containment weave with internal lockdown cables',
    'high-tenacity synthetic leather and breathable mesh collar',
    'padded anatomical heel counter with lateral TPU outrigger',
    'reinforced ripstop and suede cage for explosive court cuts',
  ],
  Training: [
    'abrasion-guarded mesh upper with rope-wrap midfoot saddle',
    'structured knit chassis with TPU heel clip for heavy lifts',
    'breathable dual-density mesh offering locked-in lateral stability',
    'flexible forefoot weave paired with a rigid rearfoot frame',
  ],
  Lifestyle: [
    'premium full-grain leather and suede panel construction',
    'soft sock-like stretch knit upper for all-day urban comfort',
    'organic cotton canvas paired with brushed nubuck accents',
    'perforated micro-leather upper with cushioned collar lining',
  ],
};

const MIDSOLE_OUTSOLE_TECH = {
  Running: [
    'nitrogen-infused supercritical foam midsole and high-abrasion carbon rubber outsole',
    'full-length responsive propulsion plate paired with dual-density cushioning',
    'beveled rocker geometry and wet-road traction lugs for daily mileage and tempo runs',
    'high-rebound PEBA blend midsole delivering brisk energy return on asphalt',
  ],
  Trail: [
    '4.5mm multi-directional lugs and forefoot rock-shield plate for uneven ridges',
    'high-traction sticky rubber outsole built for slick granite, gravel, and slush',
    'cushioned EVA-PEBA hybrid midsole stabilizing descents over technical terrain',
    'self-cleaning chevron lug pattern with drainage channels for stream crossings',
  ],
  Basketball: [
    'dual-pod forefoot zoom cushioning and herringbone hardwood traction outsole',
    'responsive court-feel foam with wide lateral flange for hard step-backs',
    'impact-absorbing heel crash pad and non-marking multidirectional tread',
    'full-length torsional shank supporting quick vertical takeoffs and landings',
  ],
  Training: [
    'wide flat heel platform for barbell stability with flexible forefoot flex grooves',
    'dual-density midsole combining firm rearfoot support and soft forefoot landing',
    'high-wrap rubber sidewalls engineered for sled pushes and turf sprints',
    'low-stack responsive cushioning tuned for HIIT, kettlebell, and agility drills',
  ],
  Lifestyle: [
    'ergonomic memory-foam footbed atop a lightweight sculpted EVA cupsole',
    'vulcanized natural rubber outsole delivering classic street grip and flex',
    'cushioned heel wedge and breathable cork-blend insole for 12-hour wear',
    'durable textured cupsole crafted for everyday city commutes and travel',
  ],
};

const ALL_UK_SIZES = [6, 7, 8, 9, 10, 11, 12];

/**
 * Deterministic pseudo-random generator (Mulberry32) for repeatable catalog generation.
 * @param {number} seed
 * @returns {() => number}
 */
function createRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pick an integer in [min, max] inclusive.
 */
function randInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

/**
 * Pick one element from an array.
 */
function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

/**
 * Generate a realistic Indian retail INR price ending in 99 or 49 within [min, max].
 */
function generatePriceInr(rng, minPrice, maxPrice) {
  const minHundreds = Math.ceil((minPrice + 1) / 100);
  const maxHundreds = Math.floor((maxPrice + 1) / 100);
  const hundreds = randInt(rng, minHundreds, maxHundreds);
  const ending = rng() < 0.8 ? 99 : 49;
  const candidate = hundreds * 100 - 100 + ending;
  return Math.min(maxPrice, Math.max(minPrice, candidate));
}

/**
 * Generate a realistic UK size run between UK 6 and UK 12.
 */
function generateAvailableSizes(rng) {
  if (rng() < 0.45) {
    return [...ALL_UK_SIZES];
  }
  const sizes = ALL_UK_SIZES.filter(() => rng() < 0.72);
  if (sizes.length === 0) {
    return [7, 8, 9, 10];
  }
  return sizes;
}

/**
 * Generate a release date string (YYYY-MM-DD) across 2024-01-01 to 2026-11-28.
 */
function generateReleaseDate(rng) {
  const startMs = Date.UTC(2024, 0, 1);
  const endMs = Date.UTC(2026, 10, 28);
  const chosenMs = startMs + Math.floor(rng() * (endMs - startMs));
  const date = new Date(chosenMs);
  return {
    iso: date.toISOString().slice(0, 10),
    year: date.getUTCFullYear(),
  };
}

/**
 * Build a single realistic footwear catalog record.
 * @param {number} index 1-based record index
 * @param {() => number} rng
 */
function buildProductRecord(index, rng) {
  const brand = BRANDS[index % BRANDS.length];
  const category = CATEGORIES[Math.floor(index / BRANDS.length) % CATEGORIES.length];
  const family = pick(rng, MODEL_FAMILIES[category.name]);
  const edition = pick(rng, EDITIONS);
  const colorway = pick(rng, COLORWAYS);
  const { iso: releaseDate, year } = generateReleaseDate(rng);

  const sku = `${brand.code}-${category.code}-${year}-${String(index).padStart(5, '0')}`;
  const name = `${brand.name} ${family} ${edition}`;
  const priceInr = generatePriceInr(rng, category.minPrice, category.maxPrice);
  const weightGrams = randInt(rng, category.minWeight, category.maxWeight);
  const stockQuantity = rng() < 0.04 ? 0 : randInt(rng, 5, 180);
  const availableSizes = generateAvailableSizes(rng);

  const upper = pick(rng, UPPER_TECH[category.name]);
  const sole = pick(rng, MIDSOLE_OUTSOLE_TECH[category.name]);
  const description =
    `Built by ${brand.name} for ${category.name.toLowerCase()} athletes and everyday performers across India, ` +
    `the ${family} ${edition} in ${colorway} pairs a ${upper} with a ${sole}. ` +
    `Tipping the scale at ${weightGrams}g, it balances responsive comfort, reliable grip, and long-haul durability.`;

  return [
    sku,
    name,
    brand.name,
    category.name,
    priceInr,
    stockQuantity,
    availableSizes,
    weightGrams,
    colorway,
    releaseDate,
    description,
  ];
}

/**
 * Build a batched parameterized INSERT statement for N product rows.
 * @param {Array<Array>} rows
 */
function buildBatchInsertQuery(rows) {
  const values = [];
  const placeholders = rows.map((row, rowIdx) => {
    const offset = rowIdx * COLUMNS_PER_ROW;
    for (const colVal of row) {
      values.push(colVal);
    }
    const cols = Array.from({ length: COLUMNS_PER_ROW }, (_, i) => `$${offset + i + 1}`);
    return `(${cols.join(', ')})`;
  });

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
    ON CONFLICT (sku) DO NOTHING
  `;

  return { sql, values };
}

/**
 * Seed 10,000 footwear catalog records in batches of 500 inside transactions.
 * @param {{ closePool?: boolean }} [options]
 * @returns {Promise<number>} Total rows in products after seeding
 */
async function seedCatalog({ closePool = true } = {}) {
  const startTime = Date.now();
  const rng = createRng(20261129);
  const client = await pool.connect();

  let totalInserted = 0;

  try {
    console.log(`Seeding ${TOTAL_PRODUCTS} footwear catalog records in batches of ${BATCH_SIZE}...`);

    for (let batchStart = 1; batchStart <= TOTAL_PRODUCTS; batchStart += BATCH_SIZE) {
      const batchEnd = Math.min(batchStart + BATCH_SIZE - 1, TOTAL_PRODUCTS);
      const batchRows = [];

      for (let i = batchStart; i <= batchEnd; i++) {
        batchRows.push(buildProductRecord(i, rng));
      }

      const { sql, values } = buildBatchInsertQuery(batchRows);

      await client.query('BEGIN');
      try {
        const res = await client.query(sql, values);
        await client.query('COMMIT');
        totalInserted += res.rowCount || 0;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    const countResult = await client.query('SELECT COUNT(*)::INTEGER AS total_count FROM products;');
    const totalCount = countResult.rows[0].total_count;
    const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(2);

    console.log(
      `Catalog seeding finished in ${elapsedSec}s. New rows inserted: ${totalInserted}. Total rows in products: ${totalCount}.`
    );

    return totalCount;
  } finally {
    client.release();
    if (closePool) {
      await pool.end();
    }
  }
}

if (require.main === module) {
  seedCatalog()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Catalog seeding failed:', err.message);
      process.exit(1);
    });
}

module.exports = { seedCatalog };

