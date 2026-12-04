# THUDAKKAM brand assets

| File | Use |
|---|---|
| `thudakkam-logo-primary.pdf` | Original logo supplied by the product owner (2026-12-04), vector |
| `thudakkam-logo-primary.svg` | Vector conversion of the PDF (transparent background) for web and design tools |
| `thudakkam-logo-primary-1024.png` | 1024 px raster preview |

The logo is a stacked lockup: monogram, Malayalam wordmark തുടക്കം, the English wordmark *Thudakkam* (italic serif) and **MATRIMONY** in spaced gold capitals, separated by gold rules and a heart.

## Colours measured from the logo

| Role in logo | Gradient | Mid / flat equivalent |
|---|---|---|
| Monogram and Malayalam wordmark | `#3876A9` → `#072A63` (royal blue → deep navy) | `#124E8B` |
| Hearts, dot, highlight strokes, rules, MATRIMONY | `#EED790` → `#BD862A` (light gold → antique gold) | `#D4A853` (approx.) |

**Note:** the logo is **blue and gold**, while decision D-14 specifies **deep purple and gold**. The palette in `tokens.json` (Phase 1) waits for the product owner to resolve this; see PRODUCT_DECISIONS.md.

## Contrast (WCAG 2.1) for UI use

| Foreground on background | Ratio | Suitable for |
|---|---|---|
| Navy `#072A63` on white | 13.8 : 1 | All text |
| Blue `#124E8B` on white | 8.4 : 1 | All text, primary buttons |
| Blue `#3876A9` on white | 4.9 : 1 | Body text (AA), links |
| Antique gold `#BD862A` on white | 3.2 : 1 | Large text and icons only; **not** body text |
| Light gold `#EED790` on white | 1.4 : 1 | Decoration only |
| Light gold `#EED790` on navy | 9.7 : 1 | Text on dark/navy surfaces |
| Antique gold `#BD862A` on navy | 4.4 : 1 | Large text on navy |

## Variants still needed

The thin swirls, the small hearts and the gold rules will disappear at small sizes, so these extra versions will be needed:

1. **Horizontal lockup** (monogram + wordmark side by side) for website headers and dashboard top bars.
2. **Monogram-only mark** without the fine swirls, for the app icon, favicon and notification icon (readable at 16–48 px).
3. **Reversed version** (light gold / white on navy) for dark mode and dark backgrounds.
4. **Single-colour version** (navy only and white only) for SMS/email headers, documents and embossing.

Phase 1 can derive simple placeholder versions of 1–3 from this vector; final versions should come from the designer.
