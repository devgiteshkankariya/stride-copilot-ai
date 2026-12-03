# Margin, Pricing & Stock Protection Guardrails

## 1. Gross Margin Definition
All discount recommendations must be validated against unit Cost of Goods Sold (`cost_inr`) and selling price (`sale_price_inr`):

$$\text{Gross Margin \%} = \frac{\text{sale\_price\_inr} - \text{cost\_inr}}{\text{sale\_price\_inr}} \times 100$$

No automated or PM-initiated markdown may produce a **negative margin** or breach the SKU's `min_margin_pct` without Category Head approval.

---

## 2. Lifecycle Discount Caps & Margin Floors

| SKU Lifecycle Stage | Days Since `release_date` | Max Regular Discount | Max Festival / EOSS Discount | Minimum Gross Margin Floor |
|---|---|---|---|---|
| **New Launch** | `< 60 days` | `0%` (full price) | `10%` (VIP / early-access only) | `42%` |
| **Core Growth** | `60 – 180 days` | `10%` | `25%` | `30%` |
| **Mature Catalog** | `181 – 365 days` | `20%` | `35%` | `24%` |
| **Clearance / Aging** | `> 365 days` | `30%` | `45%` | `18%` |

---

## 3. Inventory Scarcity & Stock-Out Protection
- **Low-stock freeze**: Do **not** recommend discounts on any SKU where `stock_quantity < 15` unless it is explicitly flagged for end-of-life discontinuation.
- **Bestseller protection**: High-velocity SKUs (`units_sold_30d >= 45` with healthy sell-through) must be capped at **<= 15% discount** even during Diwali or Republic Day sales to avoid margin giveaway on organic demand.

---

## 4. Approval Escalation Matrix
- **Up to 20% discount (margin >= `min_margin_pct`)**: Product Manager can approve directly.
- **21% to 35% discount**: Requires Category Manager sign-off + historical festival uplift justification.
- **Above 35% discount or margin < 20%**: Requires VP Merchandising & Finance approval (clearance/liquidation only).
