# Kiln · Porcelain UI

Use [globals.css](app/globals.css) for layout and typography tokens, [ui.ts](lib/ui.ts) for control styles and [layout.tsx](app/layout.tsx) for the shared page frame. Keep the navy field, pale type and porcelain borrow form. Cinnabar signals risk.

## Spacing

The base unit is 4px at the default font size. Use the same role for the same relationship across pages. Set spacing once on the parent with `gap-*` or `space-y-*`. For adjacent sections with independent wrappers use `mt-section` on the later section. Avoid combining both approaches for a single gap.

Widths and heights below refer to the browser viewport in CSS pixels at a 16px root size. The CSS uses rem units so a larger default font also gives the controls room to grow.

| Role and utility | Width <1024 | Desktop height <688 | 688–752 | 753–863 | ≥864 |
|---|---:|---:|---:|---:|---:|
| Header padding per side, `py-bar` | 16 | 12 | 16 | 16 | 16 |
| Main padding, steps to title, title to content, content to actions, `py-section` / `mb-section` / `mt-section` | 20 | 16 | 20 | 24 | 32 |
| Card and dialog padding, `p-panel` | 16 | 16 | 20 | 24 | 28 |
| Between cards, `gap-gutter` | 16 | 16 | 20 | 24 | 24 |
| Between field groups, `gap-group` / `space-y-group` | 16 | 12 | 12 | 16 | 20 |
| Within a notice or footer, `py-inset` | 12 | 8 | 8 | 12 | 16 |

- `shell` aligns header, content and footer within 1160px. Horizontal padding is 16px below 640px and 24px above.
- Use 4px between a label and its value, 8px between related controls or data rows, and 12px between an icon and supporting copy. Use `page-heading` and `page-actions` for title and action rows.
- Change spacing roles centrally. Let long translations, validation messages, expanded details and larger fonts extend the page naturally.
- Use 16px corners for panels, 12px for fields and insets, 8px for segments and fully rounded buttons. Regular buttons use `min-h-control` (40px desktop, 44px below 1024). The borrow form uses a 56px amount field, 44px actions and a 4px inset around the segments.

## Typography

| Use | Style |
|---|---|
| Amount headline | Fraunces, `text-hero`, 36px on mobile and 44 / 52 / 56px on desktop |
| Page title | Shared `h1`, Fraunces, `text-page`, 30px on mobile and 32 / 36 / 40px on desktop |
| Card and dialog titles | Fraunces 20 / 24px |
| Group heading | Instrument Sans 16px, semibold |
| Body, navigation and buttons | Instrument Sans 14px with 20px line height |
| Secondary copy and metadata | `text-caption` 13px with 20px line height. Use 12px for badges and mobile step labels |
| Quantities and addresses | JetBrains Mono with `figure` for tabular values. Use 14px for rows, 20px for metrics and 24–30px for focal values |

Keep the Chinese fallbacks in the font families. Let text wrap and keep units with amounts. A badge inside a numeric value uses the sans family.

## Review checks

- Check Amount through completed Progress in English and Chinese at 1280×650, 1366×768 and 1440×780. Check both sides of height breakpoints and the 1024px desktop boundary.
- At default zoom, verify that the main action and all required information fit without scrolling on the usual desktop path. Inspect the gap above and below Steps as well as the page height. Do not clip overflow.
- Check the wallet, address confirmation and risk details with keyboard focus. Validate that the amount and address errors remain readable.
- At 320px and 390px wide, check wrapping, touch controls, selected strategy visibility and the sticky action area. Keep the entire form reachable.
