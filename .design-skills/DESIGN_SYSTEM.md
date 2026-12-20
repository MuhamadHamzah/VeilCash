# VeilCash (`veilcash.pro`) Design System

Synthesized from the downloaded anti-slop and modern UI skills in `.design-skills/`:
- `anthropics/skills` (`frontend-design`)
- `heydamir/unslop` (`SKILL.md`, `signs.md`, `tokens.md`, `visuals.md`, `effects.md`) — CC BY 4.0 credit to Damir Sokolovsky (`@heydamir`)
- `nextlevelbuilder/ui-ux-pro-max-skill` (`SKILL.md`, `pro-rules.md`)
- `ibelick/skills` (`baseline-ui`, `fixing-accessibility`, `fixing-motion-performance`)

---

## 1. Design Direction

- **Product:** VeilCash issues zero-knowledge USDC cash links and multi-claim drops on Stellar/Soroban so senders and receivers remain unlinked on-chain while preserving selective-disclosure compliance receipts.
- **Character:** Tactile, exact, cryptographic, calm.
- **World:** Archival security paper, engraved guilloché filigree, crisp treasury ink, and a mint settlement ledger.
- **One Bright Element:** The **Digital Bearer Banknote Card** — rendered in code with engraved border geometry, denomination & local currency tag, cryptographic serial fingerprint, scannable QR code, and escrow/privacy seal. All surrounding navigation, forms, and status chrome stay quiet.
- **Signature Detail:** Monospace cryptographic serial stamp (`VC-XXXX-XXXX`) and subtle corner registration marks on bearer instruments and compliance certificates.

---

## 2. Color Ramp & Semantic Tokens

Built from a single **Warm Paper** neutral ramp plus one **Security Emerald** accent.

### Light Primary Surface (Warm Paper)
| Token | Hex | Usage | Contrast vs `#FDFBF7` |
|---|---|---|---|
| `--vc-bg-page` | `#F7F4EE` | Page canvas (archival rag paper) | — |
| `--vc-bg-surface` | `#FDFBF7` | Banknote card, primary forms, receipts | — |
| `--vc-bg-raised` | `#EFE9DF` | Inputs, secondary buttons, trays | — |
| `--vc-border-hairline` | `rgba(31, 27, 22, 0.09)` | 1px card, divider, and input borders | — |
| `--vc-border-strong` | `rgba(31, 27, 22, 0.18)` | Active input focus border, print rules | — |
| `--vc-text-primary` | `#1F1B16` | Primary headings, body, active controls | 16.4:1 |
| `--vc-text-secondary` | `#5E554A` | Descriptions, form helpers, secondary labels | 7.1:1 |
| `--vc-text-muted` | `#72695E` | Meta timestamps, monospace captions | 5.2:1 |

### Single Brand Accent (Security Emerald)
| Token | Hex | Usage |
|---|---|---|
| `--vc-accent` | `#0B6E4F` | Primary CTA fill, active mode border, banknote guilloché ink (6.3:1 vs `#FFFFFF`) |
| `--vc-accent-hover` | `#08583F` | Primary CTA hover |
| `--vc-accent-ink` | `#095B41` | Accent text/links on `#F7F4EE` / `#FDFBF7` |
| `--vc-accent-wash` | `rgba(11, 110, 79, 0.08)` | Selected option fill, active pill tint |

### Semantic Status (Toned to Warm Paper)
| Token | Hex | Usage |
|---|---|---|
| `--vc-positive` | `#15803D` | Proof verified, USDC settled, valid receipt |
| `--vc-negative` | `#B91C1C` | Invalid link, nullifier already spent, form error |
| `--vc-warning` | `#A16207` | Fallback FX reference rate, unconfigured contract notice |

### Strict Anti-Slop Prohibitions
- **NO** purple, violet, or indigo gradients anywhere.
- **NO** gradient text, neon borders, colored glows, or blurred background blobs.
- **NO** glassmorphism (`backdrop-filter: blur(...)` cards).
- **NO** emojis in UI labels, buttons, headings, or navigation.

---

## 3. Typography

- **Interface Sans (`--font-sans`):** `Instrument Sans` — clean, humanist technical geometry for forms, navigation, and copy.
- **Display Serif (`--font-display`):** `Newsreader` — reserved strictly for hero headline and banknote denomination figures. Never used on buttons or small labels.
- **Monospace (`--font-mono`):** `JetBrains Mono` — Stellar addresses, commitment hashes, nullifier hashes, stroop amounts, and live FX quotes.

### Type Scale & Rules
| Role | Size | Line Height | Weight | Tracking |
|---|---|---|---|---|
| Meta / Mono label | `12px` | `16px` | `400` | `+0.01em` |
| Secondary / Caption | `13–14px` | `20px` | `400` | `0` |
| Body / Nav | `15px` | `22px` | `400–500` | `0` |
| Wordmark | `18px` | `1` | `600` | `-0.01em` |
| Card / Note figure | `28–36px` | `1.05` | `500` | `-0.02em` |
| Page title | `28–34px` | `1.15` | `500` | `-0.02em` |
| Hero headline | `40–56px` | `1.05` | `500` | `-0.025em` |

- **Weights:** Strictly `400`, `500`, and rare `600` (never `700–900`).
- **Case:** Sentence case everywhere. No `ALL CAPS` wide-tracked eyebrows.
- **Numerals:** `font-variant-numeric: tabular-nums` on all currency values, counts, balances, and timestamps.
- **Line Measure & Wrapping:** `< 80ch` body measure (`max-w-prose`), `text-balance` on headings, `text-pretty` on paragraphs.

---

## 4. Layout, Spacing & Nested Radius Math

- **4px Grid:** All margins, paddings, gaps, and control heights use multiples of `4px` (`4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96`). Zero arbitrary pixel offsets like `mt-[13px]`.
- **Viewport & Layout:** Use `min-h-dvh` / `h-dvh` (never `h-screen`). Max container width `1200px` with `24px` (`px-6`) horizontal padding on desktop and `16px` (`px-4`) on mobile. Zero horizontal overflow at `375px`.
- **Nested Radius Formula:** `innerRadius = max(4px, outerRadius - padding)`.
  - Panels / Banknote frame: `16px` (`rounded-2xl`)
  - Cards: `12px` (`rounded-xl`)
  - Controls / Inputs / Buttons: `8px` (`rounded-lg`)
  - Keycaps / Micro badges: `4px` (`rounded`)
- **Touch Targets:** Minimum `44px` height (`min-h-11`) for all interactive buttons, tabs, and mobile controls.
- **Fixed Z-Index Scale:** Base `0`, Sticky Header `20`, Popover/Menu `30`, Modal/Dialog `40`, Toast/Alert `50`.

---

## 5. Icons, Copy & Interactive Craft

- **Iconography:** `lucide-react` exclusively, `16px` (`size-4`) inside controls or `18px` inside nav/cards, `strokeWidth={1.5}`, colored via secondary/muted text role. Decorative icons carry `aria-hidden="true"`. Icon-only buttons require explicit `aria-label`.
- **Voice & Copy:** Active voice, plain verbs, sentence case, zero exclamation marks, zero hype adjectives (*seamless*, *revolutionary*, *unlock*, *magic*), no trailing periods on buttons/labels/headings, no `→` appended to buttons.
- **Forms & Paste:** Every input has an explicit `<label>`, helper text, and inline error linked via `aria-describedby` + `aria-invalid`. Never block paste on note links, addresses, or JSON receipts.

---

## 6. Motion & Performance

- **Easing:** `cubic-bezier(0.22, 1, 0.36, 1)` across all transitions.
- **Durations:** `140ms` hover/press, `180ms` dropdowns, `320ms` single initial reveal.
- **Properties:** Animate **only** compositor properties (`transform`, `opacity`) and small local color/border swaps (`transition-colors`). Never use `transition-all`, `animate-pulse` on static items, `hover:scale` on cards, or layout animations (`width`, `height`, `top`, `left`).
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` zeroes animation and transition durations.

---

## 7. Accessibility Floor

- WCAG AA contrast (`>= 4.5:1` text, `>= 3:1` UI borders/icons).
- Visible `:focus-visible` `2px` outline in `--vc-accent` with `2px` offset.
- Native HTML elements (`<button>`, `<a>`, `<input>`, `<select>`) before ARIA workarounds.
- `aria-live="polite"` regions for browser ZK proving progress and Stellar Testnet transaction status.

---

## 8. Print Stylesheet (`@media print`)

When printing a bearer banknote or compliance certificate (`window.print()`):
1. Hide navigation bar, share buttons, form chrome, and decorative UI (`data-print-hide`).
2. Reset background to `#FFFFFF` and ink to `#111111` for crisp thermal/laser legibility.
3. Preserve banknote border hairline, denomination, QR code SVG/canvas, full `#v=1&...` claim URL (when bearer chooses to print), commitment serial, and receipt metadata inside `break-inside: avoid`.
