# BarMaid Architecture & Agent Continuity Guide

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

---

## Project Identity & Architectural Contract
- **Entity**: BarMaid is an independent B2B POS optimization utility operated under D6 Digital LLC.
- **Scope Boundary**: BarMaid strictly handles POS catalog hygiene, modifier deduplication, menu OCR, vendor invoice parsing, and register button ergonomics directly for coffee shop registers (Square / Clover).
- **Isolation from SipCash**: BarMaid NEVER handles consumer mobile ordering, digital wallets, or customer payment arbitration. Its primary output to SipCash is a clean, normalized, canonical catalog pushed to the shared SipCash Supabase database, strictly scoped by `merchant_slug`.

---

## Session History & Milestones

### Milestone 1: Square Cloud Integration & Foundation (Sept 2026)
- Verified Square Cloud catalog queries and batch updates against Square Production API using the legacy client endpoint.
- Enforced clean Next.js App Router structure housing `/api/catalog` and `/api/ocr`.
- Verified scoping under initial test tenant `konnowac-coffee`.

### Milestone 2: Menu Vision Pipeline & Ergonomics Studio (Sept 27–29, 2026)
- **Vision Pipeline**: Operational `@google/genai` vision pipeline (`app/api/ocr/route.ts`) supporting automatic fallback. Successfully extracted menu structures from Old Town Cafe walk-up boards (Classics, Big Train, Boba, Kiddie Corner, and Energy Drinks flavor matrices).
- **Regional Heuristics Established**: Café drive-thru baseline sizing:
  - Hot: 12 oz, 16 oz, 20 oz (with 8 oz short / 32 oz optional).
  - Cold / Energy: 16 oz, 24 oz, 32 oz.
  - Energy drink additives (Lotus, Red Bull) established strictly as modifiers.
- **5×4 Ergonomics Studio**: Built mock register layout solving grid population across 53 items within an 80-item capacity limit with grid layout synchronization.

### Milestone 3: 8-Step Client Onboarding Pipeline (Oct 19, 2026)
- Replaced visual POS screen comparison (Dropzone B) with direct Cloud POS OAuth.
- Expanded intake from simple chalkboards to an 8-step end-to-end client setup pipeline:
  1. **Business License Intake**: OCR extraction of legal name, DBA, address, and slug creation.
  2. **Menu & Sign Board Intake**: Multi-image OCR parsing drink categories, base sizes, and board pricing.
  3. **Vendor Invoice Intake**: OCR ingestion of distributor delivery slips (Dillanos, Torani, Big Train) to isolate retail SKUs, flavor modifiers, and filter backroom disposables.
  4. **Guided Rule Verification**: Quick prompt confirming cup size defaults, espresso shot recipes, and upcharge thresholds.
  5. **POS OAuth Handshake**: Merchant connects Square/Clover; BarMaid pulls existing catalog snapshot.
  6. **Ergonomic Layout Selection**: Merchant selects register layout archetype (`Balanced`, `Speed`, `Retail`, or `Drive-Thru` — surfaced in Studio templates as `Fast-Cash` for Speed/Drive-Thru, `Specialty` for Balanced beverage families, and `Color-Zoned` for Station/Retail blocks).
  7. **Automated Catalog Push**: BarMaid runs batch API upsert to POS cloud and exports canonical catalog to Supabase for SipCash.
  8. **Field Deployment**: On-site iPad/register grid arrangement and test charge.

---

## Active Architecture & Routing

### App Router Structure
```text
app/
├── api/
│   ├── catalog/          # Square / Clover catalog read & dual-mode /api/catalog/sync
│   ├── ocr/              # @google/genai vision parser for licenses, boards & /api/ocr/invoice
│   ├── oauth/            # Authenticated Square / Clover OAuth redirect & callback handlers
│   ├── operator/session/ # HttpOnly signed operator session unlock/lock endpoint
│   └── pos/connect/      # Ephemeral server-side POS token verification & vault binding
├── components/           # Shared PipelineHeader stepper & OperatorAuthBadge
├── dashboard/            # Master Command Center (layered client project folders; root '/' home)
├── lib/                  # Shared pipeline-store, supabase-admin, operator-auth, pos-token-store & audit-log
├── onboard/
│   ├── intake/           # Step 1: Document Intake, Gated OCR & Past Sessions / History drawer
│   ├── rules/            # Step 2: Business Rules, Cup Sizing Matrix & Square/Clover Simulator
│   ├── connect/          # Step 3: Cloud POS Connection & Live Catalog Snapshot
│   └── review/           # Step 5: Pre-Flight Checklist, Dual-Mode Selector & SipCash/Square Sync
├── studio/               # Step 4 route alias forwarding /studio?... -> /?tab=studio&merchant=[slug]
└── page.tsx              # Redirects bare '/' to /dashboard; renders Step 4 Ergonomics Studio when ?tab=studio or ?merchant= is set
```

### BarMaid Onboarding & POS Optimization Engine — Milestone Summary (v0.60)

* **Deployment Architecture**:
  - Migrated active mobile testing from local dev (`192.168.88.5:3000`) to production HTTPS on Vercel (`barmaid-green.vercel.app`)[cite: 17].
  - Completely resolved mobile Safari WebSocket/HMR disconnect reloads and iOS camera memory crashes.

* **Step 1: Document Intake & Multi-Source OCR**:
  - Ingested and parsed physical menu boards and distributor delivery invoices for `highway-espresso`[cite: 22, 23, 24, 25].
  - Normalized and deduplicated catalog into 43 drinks, 40 modifiers, 3 retail SKUs, and 8 excluded backroom supplies[cite: 22, 23, 24, 25].
  - Added interactive classification override dropdowns (e.g., remapping retail snack items into food with real-time counter recalculation).

* **Step 2: Business Rules & Matrix Config**:
  - Implemented persistent hydration using `barmaid_intake_stage` in `localStorage`, maintaining state across forward and backward wizard navigation.
  - Retained verified merchant profile (`highway-espresso`), cup size defaults, espresso shot recipe heuristics, and modifier add-on pricing rules.

* **Step 3 & Ergonomics Studio Navigation**:
  - Replaced passive alert banners on POS connection buttons with an interactive modal supporting direct Bearer access token input and cloud OAuth handshake.
  - Scoped the Ergonomics Layout Studio to the active `merchant_slug` (`highway-espresso`) and added top-level persistent return navigation back to `/onboard/connect`.

* **Verification Tag**:
  - `git tag v0.60-onboarding-pipeline-road-ready` pushed to `d6fergus-tech/barmaid` on GitHub.
  ### BarMaid Onboarding & POS Optimization Engine — Milestone Summary (v0.66)

* **Deployment & Production Status**:
  - Running live on production HTTPS via Vercel (`barmaid-green.vercel.app`).
  - Clean client-side persistence and zero iOS Safari camera or refresh loop regressions.

* **Step 1: Document Intake & Merchant Identity**:
  - Implemented automatic OCR extraction of business trade names directly from exterior signage and chalkboard menu headers in Dropzone 2.
  - Decoupled **DBA / Trade Name** (operating storefront identity) from **Legal Entity Name** (official state license/LLC registration), allowing onboarding to begin immediately without requiring an initial business license.
  - Auto-derives clean kebab-case `merchant_slug` baselines that synchronize across downstream steps.
  - Fixed full merchant reset to completely purge `barmaid_intake_stage` and `barmaid_rules_config` from `localStorage`, ensuring a true blank state (`unassigned`, 0 counts) when starting a new stand.

* **Multi-Client Session Archive & Master Purge**:
  - Implemented persistent multi-client session store (`barmaid_saved_sessions`).
  - Added dedicated **Past Sessions / History** slide-over drawer on **Step 1: Document Intake** (`/onboard/intake`, also accessible from Step 2 Rules; distinct from `/dashboard`, which displays layered client project folder cards), supporting individual shop reloading, JSON file backup exports, and a full master "Purge All Sessions" control for resetting between field test runs.

* **Step 2 & Step 3: Dynamic Grid & Auth Modals**:
  - Removed all hardcoded mock fallback tiles (*Dillanos One Love*, *Bacon Gouda Ciabatta*, *12oz Drip*); the register simulator and Studio matrix now dynamically bind strictly to active staged items or render clean `[Empty Slot]` placeholders when unassigned.
  - Converted Square and Clover connections to interactive overlay modals supporting direct Bearer access token input and cloud OAuth handshakes.
  - Added persistent header return navigation from the Ergonomics Layout Studio back to Step 3.

* **Verification Tag**:
  - `git tag v0.66-menu-board-merchant-extraction-complete` pushed to `d6fergus-tech/barmaid` on GitHub.
  ## Session Update: October 27, 2026 — Milestone v0.90-single-flow-unification-complete

### 1. Architectural & Routing Unification
- **Master Command Console Root Entry:** Configured `app/page.tsx` so that root visits (`/`) without active parameters automatically route to `/dashboard`, establishing the layered client project folders as the primary home base.
- **Single Linear 5-Step Pipeline:** Retired conflicting in-page tabs (`Dual-Intake & Staging`, `Review & Deploy`) in favor of a unified global stepper banner:
  - `Step 1: Document Intake` (`/onboard/intake?merchant=[slug]`)
  - `Step 2: Business Rules` (`/onboard/rules?merchant=[slug]`)
  - `Step 3: POS Connect` (`/onboard/connect?merchant=[slug]`)
  - `Step 4: Ergonomics Studio` (`/?tab=studio&merchant=[slug]` canonical URL, with `/studio?merchant=[slug]` forwarding cleanly while preserving query params)
  - `Step 5: Review & Deploy` (`/onboard/review?merchant=[slug]`)
- **Forward & Backward Routing:** Step 3 links cleanly forward to Step 4, and the primary action button at the bottom of the Studio routes forward to `Step 5: Review & Deploy` (`/onboard/review`).

### 2. Studio Toolbar & Optimizer Integration
- **Surface In-Studio Optimization:** Integrated the live Matrix Health Score / Tap Friction badge, `⚡ Auto-Optimize Layout`, and `↺ Undo Optimization` snapshot controls directly into the Step 4 Studio header toolbar.
- **Integrated Control Set:** Layout archetypes (`Balanced`, `Speed`, `Retail`, and `Drive-Thru` — configured in Studio via `Fast-Cash` [Speed / Drive-Thru], `Specialty` [Balanced], and `Color-Zoned` [Station & Retail], alongside `Flat Speed Grid` vs. `Category-First` navigation and `iPad Stand 5×4` vs. `Square Terminal Portrait` hardware frames) operate cohesively on the same active canvas, rendering `[Empty Slot]` tiles for unassigned slots.

### 3. Canonical SipCash Taxonomy & Dynamic Routing
- **Strict 6-Family Taxonomy:** Replaced arbitrary OCR board titles and catch-all buckets with the strict 6-family menu taxonomy mapped cleanly onto SipCash's canonical categories:
  - `Espresso Classics` (SipCash: `Hot Espresso` / `Iced Coffee`)
  - `Energy & Lotus` (SipCash: `Energy Drinks`)
  - `Cold Bar & Blended` (SipCash: `Blended`)
  - `Teas & Refreshers` (SipCash: `Teas`)
  - `Bakery & Food` (SipCash: `Bakery`)
  - `Retail & Packaged` (SipCash: `Bakery` / Retail items)
- **Dynamic Tile-to-Folder Sync:** Linked Tile Inspector station color buttons directly to `categoryName` mutations, ensuring items immediately move between category folders upon reassignment.
- **Top-Level Modifier Exclusion:** Filtered standalone modifier options out of top-level folder grids to preserve drink-first navigation.

### 4. Modifier Sheet & Variation Pricing Accuracy
- **Eliminated Size Price Heuristics:** Replaced artificial incremental offsets (`+$1.00`, `+$1.50`) in the Square Register modifier modal with direct lookups against the item's parsed `variations` array across 12oz, 16oz, 24oz, and 32oz sizes.
- **Dynamic Modifier Upcharges:** Bound add-on pricing (Alternative Milk, Extra Sweet, Extra Shot, Syrups) directly to client rules and staged modifier values.
- **Button Label Hygiene:** Stripped hardcoded size prefixes (`16oz`) from grid buttons in favor of canonical product names, with attached modifier and sizing sets visible in the Tile Inspector.

### 5. Git Milestone Checkpoints
- `v0.77-pre-unified-flow-and-optimizer`
- `v0.78-unified-flow-and-studio-optimizer-complete`
- `v0.79-pre-sippass-category-alignment`
- `v0.80-sippass-canonical-categories-complete`
- `v0.81-pre-category-reassignment-sync`
- `v0.82-category-reassignment-sync-complete`
- `v0.83-pre-strict-canonical-taxonomy`
- `v0.84-strict-canonical-taxonomy-complete`
- `v0.85-pre-strip-size-prefix-and-link-modifiers`
- `v0.86-clean-labels-and-modifier-badges-complete`
- `v0.87-pre-modifier-sheet-price-sync`
- `v0.88-modifier-sheet-price-sync-complete`
- `v0.89-pre-single-flow-unification`
- `v0.90-single-flow-unification-complete`

### 6. Next Up (Resume Target)
- Conduct end-to-end verification of `Step 5: Review & Deploy` (`/onboard/review`).
- Validate final catalog payload structure for Square Catalog API sync and Supabase multi-tenant push.


---

## Session Update: November 30, 2026 — Milestone v0.92-live-step5-sync-complete

### 1. Milestone `v0.91-build-blocker-resolved`
- Extracted shared types, storage keys, taxonomy normalizers, and session/pricing helpers into `app/lib/pipeline-store.ts` so Next.js 16 App Router pages export only valid page components, resolving `TS2344` route type compilation errors.

### 2. Milestone `v0.92-live-step5-sync-complete`
- **Shared Supabase Setup:** Installed `@supabase/supabase-js`, configured shared SipCash Supabase credentials in `.env.local` alongside a safe placeholder `.env.example` template, and added the server-only `service_role` client and SipCash table interfaces at `app/lib/supabase-admin.ts`.
- **Dual-Mode Sync Endpoint (`POST /api/catalog/sync`):** Built `app/api/catalog/sync/route.ts` enforcing strict lowercase `merchant_slug` scoping (`HTTP 400` on missing/`unassigned` slugs), mapping BarMaid's 6 families onto SipCash's 6 canonical categories (`Hot Espresso`, `Iced Coffee`, `Blended`, `Teas`, `Energy Drinks`, `Bakery`), converting cup sizes into required single-select `modifier_groups` (`Hot Cup Sizes` / `Cold / Iced Cup Sizes`) with integer `price_delta_cents`, and supporting two deploy modes:
  - `"sipcash-only"` (**Read-Only Square**): Leaves the POS register completely untouched while upserting `merchants`, `modifier_groups`, `modifiers`, `menu_items` (preserving existing `square_id` and `square_variation_id` mappings), and `menu_item_modifier_groups` in Supabase.
  - `"square-and-sipcash"` (**Full Square Update + SipCash Sync**): Batch-upserts items, cup-size variations, and modifier lists to Square Cloud v2 (`/v2/catalog/batch-upsert`), maps returned Square IDs back onto catalog rows, and syncs the canonical catalog to Supabase.
- **Step 5 Live UI (`app/onboard/review/page.tsx`):** Replaced the simulated timeout mock with a prominent dual-mode selector, real `POST /api/catalog/sync` dispatch, live sync counters (`Menu Items`, `Mod Groups`, `Modifiers`, `Group Links`, `Square Objects`), warning callouts, and error recovery controls.

### 3. Next Up (Resume Target)
- Run a live end-to-end test in `"sipcash-only"` mode with an isolated test merchant slug (such as `konowac-coffee`) and verify the synced rows in Supabase and SipCash.

---

## Session Update: November 30, 2026 — Milestone v0.93-onboarding-polish

### 1. Standard-Tier Merchant Upsert Hygiene (`app/api/catalog/sync/route.ts` & `app/lib/supabase-admin.ts`)
- Resolved the `merchants_standard_tier_gating_check` constraint warning on initial `public.merchants` upserts by explicitly setting `plan_tier: "standard"`, `barmaid_register_ui_enabled: false` (`true` only when `plan_tier === "plus"`), `barmaid_register_ui_staged: true`, and canonical SipCash Standard branding/SMS defaults (`logo_url: null`, `logo_dark_url: null`, `pwa_icon_url: null`, `background_color: null`, `brand_color_primary: "#111827"`, `brand_color_accent: "#10b981"`, `show_powered_by: true`, `theme_mode: "light"`, `storefront_template: "light"`, `winback_sms_enabled: false`) on new merchant rows, while keeping the defensive fallback intact.

### 2. Preserving User-Entered Store Identity Across OCR (`app/onboard/intake/page.tsx`)
- Updated license, menu-board, and vendor-invoice OCR handlers so that whenever the operator has already entered a non-empty **DBA / Trade Name** (or custom `merchant_slug`), OCR extraction appends menu items, modifiers, retail SKUs, and any still-blank profile fields without overwriting the user-entered shop name or `merchant_slug`.
- Fixed hydration slug-lock detection so auto-derived slugs stay synchronized when editing DBA / Trade Name while custom slugs remain preserved.

---

## Session Update: December 2026 — P0 Security Hardening, P1 Deploy Guardrails & P2 Alignment

### 1. P0 Security Hardening (`app/lib/operator-auth.ts`, `app/lib/pos-token-store.ts`, `app/lib/audit-log.ts`)
- **Server-Side Operator Auth Enforcement:** All API endpoints (`/api/catalog/sync`, `/api/catalog`, `/api/ocr`, `/api/ocr/invoice`, `/api/pos/connect`, `/api/oauth`, `/api/models`) enforce `requireOperatorAuth` against `BARMAID_OPERATOR_SECRET` via signed `HttpOnly` session cookies (`barmaid_operator_session`) or operator headers, rejecting unauthenticated callers with `401`/`403`. Retired unreferenced Milestone-1 global-token routes (`/api/catalog/seed`, `/api/clean-catalog`, `/api/deploy`, `/api/ocr/inject`) and removed implicit `NEXT_PUBLIC_DEFAULT_MERCHANT_SLUG` fallback on `GET /api/catalog`.
- **Ephemeral Server-Only POS Tokens:** Removed the `"Use Server Production Token"` (`USE_SERVER_ENV`) shortcut. Pasted Square/Clover bearer tokens are verified via `/api/pos/connect`, stored strictly server-side in a 2-hour TTL ephemeral vault + AES-256-GCM encrypted `HttpOnly` `/api`-scoped cookie, masked in the UI (`maskedToken`), and actively scrubbed from browser storage.
- **Sync Payload Validation & Audit Trail:** `POST /api/catalog/sync` enforces strict lowercase `merchant_slug` validation (`400` on missing/`unassigned`), validates item/modifier bounds, integer `price_delta_cents`, and SipCash category enums prior to database writes, and records non-secret `[BARMAID_AUDIT]` entries.

### 2. P1 Deploy Guardrails & Truthful Status Indicators (`app/onboard/review/page.tsx`, `app/components/PipelineHeader.tsx`, `app/page.tsx`)
- **Step 5 Publish Gate & Square Confirmation:** Step 5 defaults safely to `"sipcash-only"` (Read-Only Square). Publishing is disabled unless `(a)` `merchant_slug` is valid and non-`"unassigned"`, `(b)` publishable catalog item count (`drinks + food + retail`) `> 0`, and `(c)` when `"square-and-sipcash"` is selected, Square POS is actively connected and the operator checks the explicit live-write confirmation box.
- **Truthful Pre-Flight & Stepper Statuses:** Global stepper badges, Step 3 stage verification pills, and the Step 5 Pre-Flight Deployment Checklist reflect real state instead of showing green checkmarks when `merchant_slug` is `"unassigned"`, auth is locked, POS is unlinked, or `0` items are staged.
- **Live Studio Status & Matrix Health:** Studio POS pills verify live `/api/pos/connect` state (`"POS Not Connected"` when unlinked), and Matrix Health / Thumb Reach derive directly from placed grid tiles (`0/100 | Ungraded | 0.0 Avg Taps` and `0% (Empty Matrix)` when `0` active buttons are placed).

### 3. P2 Routing, Metadata & Step 1 OCR Gating (`app/studio/page.tsx`, `app/layout.tsx`, `app/onboard/intake/page.tsx`)
- **Studio Route Resolution:** Added `app/studio/page.tsx` so `/studio` (and `/studio?merchant=[slug]`) forwards cleanly into the canonical Studio URL (`/?tab=studio&merchant=[slug]`) with all query parameters preserved instead of returning a `404`.
- **BarMaid Page Metadata:** Replaced `"Create Next App"` defaults in `app/layout.tsx` and added route-segment layouts with BarMaid-specific titles and descriptions across Dashboard, Steps 1–5, and Studio.
- **Gated Step 1 OCR Extraction:** Selecting or dropping files in Step 1 Intake stages them into their dropzone first; the **Run OCR Extraction** action remains disabled with clear guardrail feedback until at least one document is staged.


