# Plan — Web visual refresh + theme styles

Spec: `docs/superpowers/specs/2026-12-03-web-visual-themes-design.md`.

- One local branch per block, one commit per block.
- Nothing is pushed.
- Every task ends with `pnpm -C web exec tsc -b` + `pnpm -C web test` green.

## Branch 1 — `feat/web-theme-foundation`

1. **Test runner.**
   - Add `vitest` (node environment) to `web/` and a `test` script.
   - Check the release age with `node scripts/dev/release-age.mjs 7 web`.
2. **Theme registry (TDD).** `src/themes/registry.ts`:
   - `THEME_STYLES`, `isThemeStyle`, `normalizeStyle`, `resolveMode`, `resolveBootTheme(raw, prefersDark)`.
   - Tests cover unknown style → `ocean`, garbage storage → defaults, and `system` → OS preference.
3. **Tokens.** `src/index.css`:
   - OKLCH values with `@theme inline`;
   - new semantic tokens;
   - ocean values in `:root` / `[data-theme=dark]`;
   - scrollbar on tokens, `custom-scrollbar`;
   - `tw-animate-css` import.
4. **Store + boot.**
   - `useThemeStore` gets `{ theme, style }`, `applyTheme`, the system listener and `theme-color`.
   - Inline boot script in `index.html`.
   - `<Toaster theme>`.
   - `html[lang]` synced from i18n.
5. **Select label (TDD).**
   - `ui/select.tsx`: `SelectValue` shows the selected item's label, via a pure `findItemLabel` helper.
   - Fixes the raw `es`, the UUID and the provider key.
6. **Primitives on tokens:**
   - `badge` (success/warning/destructive/info);
   - `button` (glow, premium = brand gradient);
   - `card` (surface tokens; `CardTitle` plain foreground);
   - fix the 4 invalid `rgba(var(--primary))` glows.
7. **Charts on tokens.**
   - `chart-tokens.ts` uses `var(--chart-N)`, with tooltip/grid/axis on tokens.
   - `useThemeColors()` hook for places that need resolved colours.
8. **i18n quick fixes:**
   - AIChatbox strings;
   - signal labels;
   - device type label;
   - humanised enum values in `Feature.tsx`;
   - map strings (HomeMap).

## Branch 2 — `feat/web-theme-styles`

1. Add `styles/themes/{aurora,forest,sunset,graphite,neon,contrast}.css` with the preview values converted to OKLCH.
2. Fonts: install `@fontsource-variable/*`, keep only Inter in the precache, and add `runtimeCaching` for the other fonts.
3. Appearance tab: `AppearanceCard`, `ThemePreview` and the mode segmented control. i18n in en/es/fr.
4. ThemeToggle becomes a menu (Light / Dark / System / More styles…).
5. Move the remaining palette classes to tokens (dashboard, weather, rules, schedules, access, reports, device detail charts, auth layout, map dark filter).

Done notes:
- `ui/dropdown-menu` moved to Radix here (pulled forward from branch 3): the
  theme menu sits at the bottom of the sidebar and needs collision-aware
  placement and keyboard support. Same controlled API, so the access tables
  did not change.
- `ui/segmented-control` and `lib/roving` (arrow-key radio groups, tested)
  were added here for the Appearance tab; branch 3 reuses them.
- `--default-border-width: var(--border-w)` makes every `border` follow the
  style (High contrast = 2px) without per-class overrides.
- `--app-word-spacing` per style: Plus Jakarta Sans (Aurora) and Manrope
  (Forest) ship a narrow space glyph that merged words under `tracking-tight`.
- Kept on purpose: third-party brand colours (GitHub/Google/Microsoft/Telegram),
  black modal scrims, colour-picker presets in `Feature.tsx`. Floor-plan
  markers are redesigned in branch 5.

## Branch 3 — `feat/web-layout`

1. Radix primitives under `ui/select`, `dialog`, `tabs` (`dropdown-menu` done in branch 2), plus new `popover`, `tooltip`, `slider`, `skeleton`, `empty-state`, `avatar` (`segmented-control` done in branch 2).
2. `ErrorBoundary` + route `errorElement`.
3. `PageHeader` adopted by every page.
4. Sidebar:
   - groups;
   - logo;
   - collapsed state persisted;
   - tooltips;
   - `aria-current`;
   - avatar menu.
5. Mobile bottom nav. The drawer closes on Escape and on backdrop tap. The chat bubble sits above the bottom nav.
6. Skeletons for the dashboard and devices on first load.

Done notes:
- Select, Dialog, Tabs and Switch run on Radix behind the old API. Dialogs
  return focus to the element that opened them (they are controlled, so Radix
  has no Trigger to go back to). `lib/select-label` was removed: Radix shows
  the selected item's label itself.
- The app uses `<Routes>`, not a data router, so `errorElement` does not
  apply: an `ErrorBoundary` wraps the whole app and each page (reset on
  route change).
- `PageHeader` is used by the list pages (dashboard, homes, devices, rules,
  schedules, appliances, reports, activity, access, settings). The form and
  detail pages keep their own header with a back button and a single h1.

## Branch 4 — `feat/web-dashboard-devices`

1. Dashboard:
   - greeting + summary + reactive live pill;
   - KPI tiles;
   - quick-control favourites, stored in localStorage per user;
   - security status;
   - climate tiles;
   - meters.
2. Devices:
   - toolbar (search, home/type/status filters, grid/list) built on a pure `filterDevices` (TDD);
   - list view.
3. DeviceCard: primary value/control, status text, signal bars, battery meter, menu on `DropdownMenu`, no forced equal heights.
4. `Feature.tsx`: segmented control for enums with ≤4 values, `Slider`, shared `Switch`, minimum 12 px text.

Done notes:
- Pure, tested modules hold the logic: `lib/device-primary` (the one switch a
  quick control may flip — never a lock, never an ambiguous multi-gang — and
  the key readings, by expose semantics), `lib/dashboard-summary` (greeting,
  security issues, comfort per home with the 19–24 °C fallback, batteries,
  signal across zigbee LQI and wifi RSSI), `lib/device-filter` (category,
  accent-free search, `?q=&home=&type=&status=` URL state), `lib/favorites`
  and `lib/value-store`.
- The "Live" pill follows the SSE connection (`useSseConnected`, a
  `useSyncExternalStore` over `sseService.subscribeConnection`).
- Favourites are stored per user on this device (`favorites-storage`) and
  toggled from the device card menu; the dashboard shows them as quick
  controls.
- Electricity prices showed US$ on dynamic tariffs: the tariff form sent the
  home's stored currency (USD by default) in every mode, and the API only
  switches to EUR when no currency is sent. The form no longer sends one in
  dynamic mode (`tariff-payload`). Homes saved before keep USD until their
  tariff is saved again.
- Command sending moved to `lib/device-commands` (shared by Devices and the
  dashboard). The grid uses `items-start` so cards keep their own height.

## Branch 5 — `feat/web-homes-plan`

1. Pure helpers (TDD):
   - `clientToPercent` / `applyZoom` coordinate maths;
   - `optimisticPositionUpdate` with rollback.
2. `HomeViewTabs` (`?view=plan|3d`) with a shared device list, selection and action layer; 3D shows the coming-soon `EmptyState`.
3. Plan view:
   - Pointer Events drag;
   - long-press / place mode instead of right-click;
   - zoom/pan;
   - edit toolbar (add, remove, undo, done).
4. `DeviceMarker` on tokens: halo per state, live value chip, names toggle, `<button aria-label>`, arrow keys in edit mode.
5. Quick-action popover + detail side panel. Improved image selector. Homes list cards with stats.
