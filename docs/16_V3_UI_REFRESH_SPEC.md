# 16 — V3 UI Refresh: modern look + iOS motion

> Why: the client said the tool "looks AI-built" (coral accent, flat grey cards, no motion).
> Direction (agreed 24 Dec 2026): full restyle in the style of the Dribbble "SEO dashboard"
> references (blue accent, soft pill navigation, bold page titles with the domain in accent,
> score rings, KPI tiles with coloured bars), plus the iOS motion system from the Flow
> project. Dark mode moves from warm greys to a deep navy-slate palette (canvas `#0B1220`, cards `#111B2E`, borders `#22314D`, text `#EEF2F8`). Overview ships first, then every page.

## 1. Tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--accent` | `#4361EE` | `#7B91F7` | primary buttons, active nav, links, chart series 1 |
| `--accent-hover` | `#3651D4` | `#8195F7` | hover on primary |
| `--accent-soft` | `#EEF1FE` | `rgba(111,134,245,.16)` | chips, nav hover, soft fills |
| `--accent-line` | `#DCE3FD` | `rgba(111,134,245,.32)` | soft borders |
| card shadow | `0 1px 2px rgba(16,24,40,.04), 0 10px 28px -16px rgba(16,24,40,.12)` | none + hairline | every white card |

- The old coral `#E85D3F` is replaced app-wide. Orgs still stored with the old default
  `#E85D3F` render with the new accent; a real white-label colour is kept.
- Status colours stay: green good, amber warn, red bad, so scores read at a glance.

## 2. Motion (ported from Flow `apps/web/app/globals.css` + `components/motion.tsx`)

- Curves: `--ease-ios: cubic-bezier(.32,.72,0,1)` (settle) and `--ease-spring` (damped
  spring, ~4% overshoot) for things that pop.
- **Press**: every button and button-like link scales to 0.96 on press and springs back.
- **Lift**: clickable tiles rise 2px with a soft shadow on hover, press to 0.985.
- **Page in**: main content fades/rises 10px on navigation (460ms ease-ios); page sections
  stagger 40ms apart.
- **Count up**: KPI numbers roll digit-by-digit (Flow odometer) on load and on change.
- **Score rings**: stroke draws from 0 to the score on load (900ms ease-ios).
- **Nav**: active pill fills with accent; hover nudges the pill and tints it.
- `prefers-reduced-motion: reduce` turns all of it off.

## 3. Components

- `components/ui/motion.tsx`: `CountUp` (odometer), `ScoreRing`, `KpiTile` (number,
  delta chip, coloured bottom bar, lift).
- `AppShell`: white sidebar, pill nav items, accent active state, soft header.
- `ProjectHeader`: bold uppercase page title + domain in accent; project name and back
  link above in small type.

## 4. Overview (first page)

1. Hero row, three cards: **Site health** ring (latest completed audit, links to Site
   Health), **Authority** (OpenPageRank /10 as a ring + referring domains),
   **AI visibility** ring (GEO share of voice).
2. KPI tiles: clicks, impressions, CTR, average position, GA4 organic sessions, referring
   domains, each with a delta chip and a coloured bar.
3. Existing sections below (insights, roadmap, charts, tables), restyled by the shared
   card and motion rules.

Data: `ProjectOverviewData.health` (optional) = latest completed audit's score, critical /
warning counts, pages crawled, completed date. Optional so frozen client publications made
before this change still render.

## 5. Verification

- Typecheck, unit tests, `next build`.
- Live: Overview for Aurex and Humble in light and dark; sidebar on desktop and phone width;
  buttons press, tiles lift, numbers roll, rings draw; reduced-motion shows final state;
  no hydration errors (#418) from the count-up (server renders final digits).
