# Mobile UI Rules (non-negotiable)
Cabin operators read this app outdoors in sunlight on budget Android phones. These rules apply to every screen in `apps/mobile`, together with the `marathi-cabin-ux` skill (56 px touch targets, Indian number format, printer/sync pills).

## Tokens
- Colours come only from the semantic tokens in `src/global.css` (`bg-background`, `bg-card`, `bg-primary-strong`, `bg-muted`, `bg-track`, `bg-primary`, `bg-primary-soft`, `bg-disabled`, `text-foreground`, `text-muted-foreground`, `text-disabled-foreground`, `border-border`, …). No raw hex in `className`, no Tailwind palette greys (`gray-*`, `slate-*`). Inline styles that need a JS colour use `palette` from `components/cabin.tsx`, which mirrors the tokens; change both together.
- Three surfaces: `bg-background` canvas → `bg-card` white card (hairline `border-border` or a soft shadow) → `bg-muted` filled inputs, chips and search bars.
- Disabled = `bg-disabled` + `text-disabled-foreground`. Never `opacity-*` on an orange (or any) control.
- Filled buttons with white text use `bg-primary-strong` (#C2410C). `primary` (#EA580C) is only for icons, active tab marks and selected borders.
- Cards are `Panel` (hairline + Android `elevation: 1`); never rely on `shadow-*`, which Android ignores.

## Rules
1. **No nested borders.** Never put a bordered input, chip or button inside a bordered card. Outer container = white card; inner elements = borderless filled surfaces (`bg-muted`). Only focused/selected inner elements get a `1.5px` `border-primary` (with `bg-primary-soft`).
2. **No cramped multi-column filters.** A screen with 3+ filters uses a horizontal `ScrollView` of compact `rounded-full` pills (`FilterPillBar`) or a single `फिल्टर` button opening an ActionSheet. Never 3+ dropdowns squeezed into one row.
3. **Mobile list anatomy, no web tables.** Never render desktop table headers (`नाव | रक्कम`). Every list row is two columns:
   - Left: bold title (`text-base font-strong`) + muted metadata (`text-sm text-muted-foreground`).
   - Right: bold `₹` amount (`font-strong tabular-nums`, right-aligned) + compact colour-coded status pill (`रोख` / `उधार`).
   Group rows by date inside rounded white cards with hairline dividers between rows.
4. **Devanagari typography.** Marathi needs vertical room so matras never clip: `leading-6` or more (`CabinText` enforces ≥1.35×), generous vertical padding, no fixed heights that cut text. Strong contrast between KPI numbers (`text-2xl font-strong`), labels (`text-xs` medium/strong) and metadata (`text-sm text-muted-foreground`).
5. **Component-first screens.** Do not compose screens from raw Gluestack primitives inline. Build and reuse shared primitives: `KpiCard`, `QuickActionTile`, `TripListItem`, `CashEntryRow`, `FilterPillBar`, `StickyFormFooter`. A new pattern used twice becomes a shared component.
