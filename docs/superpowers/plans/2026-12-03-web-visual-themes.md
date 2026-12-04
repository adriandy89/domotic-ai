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
  placement and keyboard support. Same controlled API at first; the access
  tables' row menus later became uncontrolled (see review fixes).
- `ui/segmented-control` and `lib/roving` (arrow-key radio groups, tested)
  were added here for the Appearance tab; branch 3 reuses them.
- `--default-border-width: var(--border-w)` makes every `border` follow the
  style (High contrast = 2px) without per-class overrides.
- `--app-word-spacing` per style: Plus Jakarta Sans (Aurora) and Manrope
  (Forest) ship a narrow space glyph that merged words under `tracking-tight`.
- Kept on purpose: third-party brand colours (GitHub/Google/Microsoft/Telegram),
  black modal scrims, colour-picker presets in `Feature.tsx`. Floor-plan
  markers are redesigned in branch 5.
- Review fixes (committed on branch 4):
  - The access tables' row menus are uncontrolled now. With one shared
    `openMenuId`, opening row B closed row A through its prop, so A sent focus
    back to its trigger. B's DismissableLayer saw that as a focus-outside and
    closed too, leaving no menu open.
  - The report pages use state tokens.
  - The mobile drawer closes on any navigation (`location.key`), including
    "More styles…" from /settings.
  - The Appearance previews are labelled per card.
  - Known limitation: a dialog opened from a menu item returns focus to
    `body` on Escape (the item it came from no longer exists).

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
- Review fixes (committed on branch 4):
  - **Dialogs.** Escape closes them, a click outside does not (old dialogs
    closed only from their buttons). The MCP token and Alexa secret dialogs
    (`dismiss="none"`) close only from their own button. Focus goes back to
    the menu trigger when a menu item opened the dialog (`lib/focus-return`).
  - **Drawer.** It closes when the window widens past `md`, so its modal
    layer no longer leaves the desktop inert. It returns focus to the button
    that opened it, and nav group ids are unique (`useId`).
  - **RuleForm.** Selects show a stored `false`/`0` instead of the
    placeholder.
  - **Chat.** The panel fits short screens.
  - Not changed: a Select whose value matches no item shows nothing (provider
    lists while loading).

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
- Security review fixes:
  - **Quick toggles.** A quick toggle needs one of the following:
    - zigbee: the `state` of a light/switch/fan wrapper, or a top-level `state`;
    - HA: a component whose platform is `switch`, `light` or `fan`.

    Anything that looks like a lock, alarm, siren, door, gate or valve is
    refused. That covers LOCK/UNLOCK payloads in any case, and en/es/fr names
    in the expose name, property and label. A state read under a wrapper
    property is also refused, because it would be written elsewhere.
  - HA `door/window/opening/garage_door`, `moisture` and `motion` classes map
    to contact, leak and occupancy, so the security card sees them.
  - `?q=` is capped at 100 characters and 10 distinct words.
  - Favourites skip `__proto__`, keep at most 100 ids and resolve own keys only.
- Code review fixes:
  - **Router.** `BrowserRouter useTransitions={false}`. Location updates in a
    transition made the URL-bound search drop keystrokes and move the caret;
    no route is lazy.
  - **Enum controls.** Enums with 4 or fewer values use manual activation:
    arrows move focus, Enter/Space sends. One command per arrow press would
    drive a cover through every state.
  - **Sliders.** On touch only the thumb drags (32px target); the track
    scrolls the page instead of jumping the value.
  - **Numeric fields.** They send once (Enter blurs, the last sent value is
    remembered), and an emptied field reverts.
  - **Unknown on/off states.** Not reported yet, or neither payload: the
    state shows two buttons (`BinaryToggle`, `binaryState`) instead of a
    switch that reads "off".
  - **Battery.** A null battery is no longer shown as 0%.
  - **Dashboard columns.** The columns are favourites + security and climate
    + network, so the mobile order is the DOM order.
  - Not changed: keyboard repeat on a slider still commits each step.
- Open (not in this round):
  - The command endpoint does not check home membership (pre-existing, listed
    in `docs/status/2026-11-04-revision.md`).
  - A generic relay wired to a gate cannot be told apart. Failing closed for
    it needs a per-device "no quick control" flag stored on the server.
  - The full card's switch for locks has no confirmation step.
  - Offline security sensors are not shown as "unknown".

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

Done notes:
- Pure, tested modules hold the logic:
  - `lib/map-geometry` — pointer to % through zoom and pan, clamping, zoom
    around a point, centring, arrow-key nudges;
  - `lib/placement-saver` — optimistic saves, undo and nudge bursts (see
    below);
  - `lib/map-markers` — marker state and the placed/unplaced split;
  - `homeSummary` in `lib/dashboard-summary`;
  - `lib/plan-permissions`.
- The coordinate system is unchanged: % of the 5:3 plan with `object-cover`.
  Zoom is a CSS transform on the content, so saved positions do not move.
- `PlanViewport` (Pointer Events):
  - tap, pan once zoomed, pinch (also when a finger starts on a marker);
  - wheel zoom (at a zoom limit the wheel scrolls the page);
  - long-press or right-click to add, and drop from the side list.

  In view mode an unzoomed plan lets the page scroll (`touch-pan-y`).
  The viewport is `overflow-clip`: a hidden overflow still scrolled when a
  marker took focus, which skewed pointer → %.
- Changes are saved by `lib/placement-saver` (wrapped by `usePlanActions`):
  - each change shows at once;
  - if the API refuses the newest change to a device, the device goes back
    to what the server holds, never to an older unsaved change;
  - an older save's answer never overwrites a newer or waiting change;
  - a burst of arrow-key nudges is one save and one undo step;
  - undo, "Done" and leaving the page first send the nudges still waiting;
  - failed changes leave the undo history;
  - a failed undo can be tried again.
- Role gating mirrors the API:
  - "Edit plan", "Place" and "Remove" are shown to MANAGER/ADMIN
    (`PUT /devices/position`);
  - "Change plan" is shown to ADMIN only (`PUT /homes/:id`);
  - unknown roles get a read-only plan.
- The place-mode banner sits under the plan, so the plan does not shift under
  the finger. "Place in the centre" places from the keyboard; the new marker
  then takes focus for the arrow keys.
- Dragging keeps the point where the marker was grabbed. Only one marker
  drags at a time, and the plan ignores other fingers meanwhile.
- A marker focused from the keyboard is panned into view when zoomed.
- Focus returns to the marker when the details panel closes, and to the
  device's "Place" button after "Remove" in the list.
- After a touch long-press, Chrome sends a tap that moved focus away and
  closed the add menu. A touch `pointerdown` on the plan background is
  cancelled in edit mode.
- 3D tab: a `?view=3d` placeholder (`EmptyState`) until the 3D research task.
- Differences from the plan:
  - on mobile the side panel stacks under the plan instead of a bottom sheet;
  - the list has search only, with no category or alert filters;
  - no separate `HomeViewTabs`: `HomeMapPage` holds the tabs, and the shared
    layer is `usePlanActions`, `PlanSidePanel` and the map helpers.
- Security review fixes:
  - A drop is accepted only for this home's unplaced devices. Ids are looked
    up as own keys and encoded in the URL.
  - Quick toggles: a relay (anything but a light) on a device whose name,
    description, category or model description reads as a lock, alarm,
    siren, door, gate or valve is no longer offered. The full card's switch
    is unchanged.
  - The custom image URL is capped at 500 characters, like the API.
- Open (not in this round):
  - `web/nginx.conf` sends no `X-Frame-Options` / `frame-ancestors`, so the
    SPA can be framed (clickjacking a quick toggle). This is pre-existing,
    and it is a deployment decision: check nothing embeds the app first.
  - The API does not validate `home.image` (any string up to 500
    characters, pre-existing). The client allows http(s) URLs only.
  - `PUT /devices/position/:id` checks the organisation and role but not home
    membership (pre-existing, the same as the command endpoint).
  - Quick commands from the marker popover are not hidden from USER/GUEST.
    Like the Devices page, the API refuses them.
  - Pinch does not start from a marker in edit mode, because there a finger
    on a marker drags it.
