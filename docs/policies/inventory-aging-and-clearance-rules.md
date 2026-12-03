# Inventory Aging, Velocity & Clearance Rules

## 1. Identifying Slow-Moving & Overstocked SKUs
Product Managers should segment the 10,000+ SKU catalog weekly using stock depth and 30-day unit velocity (`units_sold_30d`):

- **Fast Movers (`units_sold_30d >= 40`)**: Hold price during regular weeks; limit festival promos to `10%–15%`.
- **Steady Performers (`units_sold_30d` between `15` and `39`)**: Eligible for standard festival & national holiday tiers (`15%–25%`).
- **Slow Movers (`units_sold_30d < 15` and `stock_quantity >= 60`)**: Primary candidates for targeted tactical discounts (`20%–35%`) during holidays and EOSS.
- **Deadstock Risk (`units_sold_30d <= 5` and `stock_quantity >= 100` and age `> 180 days`)**: Immediate clearance candidate (`35%–45%` off MRP, respecting the `18%` margin floor).

---

## 2. Size-Brokenness Markdown Rule
In the Indian footwear market, **UK 8, UK 9, and UK 10** account for roughly 65% of demand.
- When a SKU is missing two or more core sizes (`8, 9, 10`) and only extreme sizes (`6, 11, 12`) remain in `available_sizes`, PMs may apply an extra **5% to 10% size-broken clearance boost** to free warehouse space before the next seasonal drop.

---

## 3. Historical Performance Benchmarking
Before setting a discount for an upcoming festival or holiday:
1. Check `discount_history` for the SKU (or same `brand` + `category` tier) during prior **Diwali**, **Republic Day**, **Independence Day**, **Holi**, and **EOSS** windows.
2. Compare **units_sold uplift** and **gross_margin_pct** against the **Regular Baseline** period.
3. Prefer the lowest discount tier that previously achieved at least **2.5x unit velocity** without violating `min_margin_pct`.
