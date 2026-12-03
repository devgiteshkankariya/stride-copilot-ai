const { pool } = require('../config/db');

const BATCH_SIZE = 500;
const COLUMNS_PER_ROW = 14;

const CAMPAIGNS = [
  {
    event_name: 'Republic Day Sale 2024',
    event_type: 'National Holiday',
    start_date: '2024-01-24',
    end_date: '2024-01-28',
    minDiscount: 20,
    maxDiscount: 25,
    upliftMultiplier: 2.6,
    categories: ['Running', 'Training', 'Lifestyle', 'Trail', 'Basketball'],
    notes: 'Republic Day flat 20-25% core catalog promo across Tier-1 and Tier-2 cities.',
  },
  {
    event_name: 'Holi Color Splash 2024',
    event_type: 'Festival',
    start_date: '2024-03-22',
    end_date: '2024-03-26',
    minDiscount: 15,
    maxDiscount: 25,
    upliftMultiplier: 2.3,
    categories: ['Lifestyle', 'Training', 'Running'],
    notes: 'Festive colorway focus during Holi weekend; high conversion on Lifestyle & Running.',
  },
  {
    event_name: 'EOSS Summer Clearance 2024',
    event_type: 'Seasonal',
    start_date: '2024-06-15',
    end_date: '2024-06-30',
    minDiscount: 30,
    maxDiscount: 40,
    upliftMultiplier: 3.1,
    categories: ['Running', 'Training', 'Lifestyle', 'Basketball'],
    notes: 'Mid-year End-of-Season liquidation for slow-moving and size-broken stock.',
  },
  {
    event_name: 'Monsoon Trail Clearance 2024',
    event_type: 'Seasonal',
    start_date: '2024-07-18',
    end_date: '2024-08-05',
    minDiscount: 15,
    maxDiscount: 25,
    upliftMultiplier: 2.8,
    categories: ['Trail', 'Running'],
    notes: 'Targeted wet-weather grip promotion for Trail GTX and water-repellent road runners.',
  },
  {
    event_name: 'Independence Day Freedom Sale 2024',
    event_type: 'National Holiday',
    start_date: '2024-08-13',
    end_date: '2024-08-17',
    minDiscount: 20,
    maxDiscount: 25,
    upliftMultiplier: 2.7,
    categories: ['Running', 'Trail', 'Basketball', 'Training', 'Lifestyle'],
    notes: 'August 15 Freedom Sale maintaining 28%+ margin floor on core footwear.',
  },
  {
    event_name: 'Diwali Maha Sale 2024',
    event_type: 'Festival',
    start_date: '2024-10-25',
    end_date: '2024-11-05',
    minDiscount: 20,
    maxDiscount: 35,
    upliftMultiplier: 4.1,
    categories: ['Running', 'Trail', 'Basketball', 'Training', 'Lifestyle'],
    notes: 'Peak festive season campaign with 4x velocity uplift and bundle cross-sells.',
  },
  {
    event_name: 'Republic Day Sale 2025',
    event_type: 'National Holiday',
    start_date: '2025-01-24',
    end_date: '2025-01-28',
    minDiscount: 20,
    maxDiscount: 25,
    upliftMultiplier: 2.7,
    categories: ['Running', 'Trail', 'Basketball', 'Training', 'Lifestyle'],
    notes: 'Republic Day 5-day campaign aligned with New Year fitness demand.',
  },
  {
    event_name: 'Holi Color Splash 2025',
    event_type: 'Festival',
    start_date: '2025-03-12',
    end_date: '2025-03-16',
    minDiscount: 15,
    maxDiscount: 25,
    upliftMultiplier: 2.4,
    categories: ['Lifestyle', 'Training', 'Running'],
    notes: 'Spring festive campaign emphasizing vibrant Lifestyle and gym Training pairs.',
  },
  {
    event_name: 'Monsoon Trail Clearance 2025',
    event_type: 'Seasonal',
    start_date: '2025-07-15',
    end_date: '2025-08-04',
    minDiscount: 15,
    maxDiscount: 25,
    upliftMultiplier: 2.9,
    categories: ['Trail', 'Running'],
    notes: 'Western Ghats & metro monsoon push on hydrophobic and lugged Trail models.',
  },
  {
    event_name: 'Independence Day Freedom Sale 2025',
    event_type: 'National Holiday',
    start_date: '2025-08-13',
    end_date: '2025-08-17',
    minDiscount: 20,
    maxDiscount: 25,
    upliftMultiplier: 2.8,
    categories: ['Running', 'Trail', 'Basketball', 'Training', 'Lifestyle'],
    notes: 'National holiday promo tier protecting hero carbon racer margins.',
  },
  {
    event_name: 'Navratri & Dussehra Run Fest 2025',
    event_type: 'Festival',
    start_date: '2025-09-26',
    end_date: '2025-10-04',
    minDiscount: 15,
    maxDiscount: 25,
    upliftMultiplier: 3.1,
    categories: ['Running', 'Lifestyle', 'Training'],
    notes: 'Pre-Diwali festive ramp-up with strong metro marathon training demand.',
  },
  {
    event_name: 'Diwali Maha Sale 2025',
    event_type: 'Festival',
    start_date: '2025-10-16',
    end_date: '2025-10-27',
    minDiscount: 20,
    maxDiscount: 35,
    upliftMultiplier: 4.3,
    categories: ['Running', 'Trail', 'Basketball', 'Training', 'Lifestyle'],
    notes: 'Flagship Diwali event; highest annual conversion and cart volume.',
  },
  {
    event_name: 'Republic Day Sale 2026',
    event_type: 'National Holiday',
    start_date: '2026-01-24',
    end_date: '2026-01-28',
    minDiscount: 20,
    maxDiscount: 25,
    upliftMultiplier: 2.8,
    categories: ['Running', 'Trail', 'Basketball', 'Training', 'Lifestyle'],
    notes: '2026 Republic Day event with strong Running & Training sell-through.',
  },
  {
    event_name: 'Regular Baseline Q3 2026',
    event_type: 'Regular',
    start_date: '2026-09-01',
    end_date: '2026-09-30',
    minDiscount: 0,
    maxDiscount: 10,
    upliftMultiplier: 1.0,
    categories: ['Running', 'Trail', 'Basketball', 'Training', 'Lifestyle'],
    notes: 'Non-festival 30-day baseline benchmark (full price or <=10% tactical markdown).',
  },
  {
    event_name: 'Diwali Maha Sale 2026',
    event_type: 'Festival',
    start_date: '2026-11-01',
    end_date: '2026-11-12',
    minDiscount: 20,
    maxDiscount: 35,
    upliftMultiplier: 4.4,
    categories: ['Running', 'Trail', 'Basketball', 'Training', 'Lifestyle'],
    notes: '2026 Diwali flagship campaign; strong demand across all UK sizes 7-10.',
  },
];

function createRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function buildInsertQuery(rows) {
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
    INSERT INTO discount_history (
      product_id,
      sku,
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
    )
    VALUES ${placeholders.join(', ')}
    ON CONFLICT (sku, event_name, start_date) DO NOTHING
  `;

  return { sql, values };
}

/**
 * Seed realistic festival, holiday, seasonal, and regular-day discount history.
 * @param {{ closePool?: boolean, maxProducts?: number }} [options]
 * @returns {Promise<number>} Total rows in discount_history
 */
async function seedPmHistory({ closePool = true, maxProducts = 2500 } = {}) {
  const startTime = Date.now();
  const rng = createRng(20261203);
  const client = await pool.connect();

  let totalInserted = 0;

  try {
    const productsResult = await client.query(
      `SELECT
         id,
         sku,
         name,
         category,
         price_inr,
         COALESCE(mrp_inr, price_inr) AS mrp_inr,
         COALESCE(cost_inr, ROUND(price_inr * 0.48)::INTEGER) AS cost_inr,
         COALESCE(units_sold_30d, 12) AS units_sold_30d,
         release_date::TEXT AS release_date
       FROM products
       ORDER BY id ASC
       LIMIT $1;`,
      [maxProducts]
    );

    const rowsToInsert = [];
    for (const product of productsResult.rows) {
      const isHeroCarbon = /Carbon Racer|AirPulse Pro/i.test(product.name);
      const baseMonthlyUnits = Math.max(4, Number(product.units_sold_30d) || 12);

      for (const campaign of CAMPAIGNS) {
        if (product.release_date > campaign.start_date) {
          continue;
        }
        if (!campaign.categories.includes(product.category)) {
          continue;
        }

        let discountPct = campaign.event_type === 'Regular'
          ? (rng() < 0.7 ? 0 : randInt(rng, 5, 10))
          : randInt(rng, campaign.minDiscount, campaign.maxDiscount);

        if (isHeroCarbon && discountPct > 15) {
          discountPct = 15;
        }

        const mrpInr = Number(product.mrp_inr);
        const costInr = Number(product.cost_inr);
        let salePriceInr = Math.round((mrpInr * (100 - discountPct)) / 100);

        // Enforce 18% absolute margin floor in historical campaigns
        const minAllowedPrice = Math.ceil(costInr / 0.82);
        if (salePriceInr < minAllowedPrice) {
          salePriceInr = Math.min(mrpInr, minAllowedPrice);
          discountPct = Number((((mrpInr - salePriceInr) / mrpInr) * 100).toFixed(2));
        }

        const grossMarginPct = Number(
          (((salePriceInr - costInr) / salePriceInr) * 100).toFixed(2)
        );

        const campaignDays =
          Math.max(
            1,
            Math.round(
              (Date.parse(campaign.end_date) - Date.parse(campaign.start_date)) / 86400000
            ) + 1
          );
        const dailyBase = baseMonthlyUnits / 30;
        const discountBoost = 1 + discountPct * 0.03;
        const jitter = 0.8 + rng() * 0.45;
        const unitsSold = Math.max(
          1,
          Math.round(dailyBase * campaignDays * campaign.upliftMultiplier * discountBoost * jitter)
        );
        const revenueInr = unitsSold * salePriceInr;

        rowsToInsert.push([
          product.id,
          product.sku,
          campaign.event_name,
          campaign.event_type,
          discountPct,
          mrpInr,
          salePriceInr,
          costInr,
          grossMarginPct,
          unitsSold,
          revenueInr,
          campaign.start_date,
          campaign.end_date,
          campaign.notes,
        ]);
      }
    }

    console.log(
      `Seeding ${rowsToInsert.length} festival/holiday/regular discount history rows in batches of ${BATCH_SIZE}...`
    );

    for (let i = 0; i < rowsToInsert.length; i += BATCH_SIZE) {
      const batch = rowsToInsert.slice(i, i + BATCH_SIZE);
      const { sql, values } = buildInsertQuery(batch);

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

    const countRes = await client.query(
      'SELECT COUNT(*)::INTEGER AS total_count FROM discount_history;'
    );
    const totalCount = countRes.rows[0].total_count;
    const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(2);

    console.log(
      `PM discount history finished in ${elapsedSec}s. New rows inserted: ${totalInserted}. Total rows in discount_history: ${totalCount}.`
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
  seedPmHistory()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('PM discount history seeding failed:', err.message);
      process.exit(1);
    });
}

module.exports = { seedPmHistory, CAMPAIGNS };
