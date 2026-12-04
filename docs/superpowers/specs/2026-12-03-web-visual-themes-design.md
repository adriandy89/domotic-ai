# Web visual refresh + theme styles — design

Approved by the user on 2026-12-03. Visual preview (7 styles × light/dark,
Settings › Appearance prototype): https://claude.ai/artifact/9uY6eYjCdajvrWhCLjttzT
The user kept **all seven styles** as previewed.

## Problem

- The SPA (`web/`) has a single cyan palette. The user wants to pick between
  several **visual styles** in Settings, each with a **light and a dark** variant,
  with a preview, while light/dark/system keeps working.
- Theming bugs:
  - `system` mode can't be re-selected and doesn't follow OS changes.
  - The theme flashes on load.
  - The `rgba(var(--primary))` glows are invalid CSS.
  - The scrollbar is dark in light mode.
  - Toasts and the map ignore the theme.
  - `CardTitle` defaults to low-contrast gradient text.
- UX debt:
  - The language select shows a raw `es`.
  - Copy is untranslated (chat, map, signal labels, `EndDevice`).
  - There are no skeletons, empty states or error boundary.
  - Hand-rolled Select/Dialog/Tabs lack focus/Escape/ARIA.
  - The floor-plan editor only works with a mouse right-click.

## Theme model

Two independent axes are set on `<html>`:

| Axis | Attribute | Values |
|---|---|---|
| Mode | `data-theme` (unchanged, so the `dark:` variant keeps working) | `light` \| `dark` (resolved from `light` \| `dark` \| `system`) |
| Style | `data-style` | `ocean` (default) \| `aurora` \| `forest` \| `sunset` \| `graphite` \| `neon` \| `contrast` |

- Each style is one CSS file at `web/src/styles/themes/<id>.css`, defining tokens for `[data-style=<id>]` (light) and `[data-style=<id>][data-theme=dark]` (dark).
- `:root` carries the ocean values, so a missing attribute is the default look.
- **Fail closed:** an unknown id falls back to `ocean` (`isThemeStyle`, `normalizeStyle`).

**Tokens:**
- Full OKLCH colours; `@theme inline` maps them to Tailwind.
- New tokens:
  - states: `success`, `warning`, `info` (+ foregrounds);
  - brand gradient: `brand-from`, `brand-to`;
  - charts: `chart-1…8`;
  - sidebar: `sidebar*`;
  - surface: `--surface-alpha`, `--surface-blur`, `--shadow-card`, `--glow`;
  - fonts: `--font-sans`, `--font-display`, `--font-mono`;
  - `--app-bg-image` / `--app-bg-size`;
  - border width: `--border-w`;
  - radius: `--radius`.

| Style | Font(s) | Radius | Surface |
|---|---|---|---|
| Océano | Inter | 12 px | soft glass |
| Aurora | Plus Jakarta Sans | 16 px | glass + mesh gradient |
| Bosque | Manrope | 12 px | solid |
| Atardecer | Nunito Sans | 20 px | solid warm |
| Grafito | Geist / Geist Mono | 6 px | flat, no shadows |
| Neón | Space Grotesk / JetBrains Mono | 4 px | glow + dot grid |
| Alto contraste | Atkinson Hyperlegible | 8 px | opaque, 2 px borders (WCAG AAA target) |

**Fonts:**
- Self-hosted with `@fontsource-variable/*` (or `@fontsource/*` where no variable build exists), for privacy and offline use in the PWA.
- Only the default font (Inter) is precached. The others are cached at runtime by workbox (`globIgnores` + `runtimeCaching`).

## Persistence and boot

- **localStorage only**, under the existing key `theme-storage`, now storing `{ theme, style }`. No backend change, so each device keeps its own choice.
- An inline script in `index.html` sets `data-theme` and `data-style` before first paint. Its logic is mirrored by `resolveBootTheme()`, which is unit-tested.
- `useThemeStore`:
  - `applyTheme()`;
  - a `matchMedia` listener while in `system`;
  - `<meta name="theme-color">` read from `--background`;
  - an optional `document.startViewTransition` fade, skipped under reduced motion.

## Settings › Appearance

- A new tab, `?tab=appearance`, with two controls:
  - **Mode:** a segmented control (Light / Dark / System).
  - **Style:** a gallery of preview cards.
- Each preview card renders a mini-app inside `<div data-style data-theme>` (split light | dark), using tokens only (no `dark:`).
- A click applies the style immediately.
- The sidebar sun/moon becomes a menu: Light / Dark / System / "More styles…".

## Visual improvements (in scope, by branch)

1. `feat/web-theme-foundation`:
   - tokens + 7th-file-ready architecture, store/boot/system mode;
   - quick fixes:
     - select label;
     - glows, `CardTitle`, scrollbar, `custom-scrollbar`;
     - `tw-animate-css`;
     - `html[lang]`;
     - toasts theme;
     - i18n of chat, signal labels and device type;
   - primitives (`badge`, `button`, `card`) and charts on tokens.
2. `feat/web-theme-styles`: the 6 extra styles, fonts, the Appearance tab, and the remaining hard-coded colours moved to tokens.
3. `feat/web-layout`:
   - grouped sidebar with avatar menu;
   - `PageHeader`;
   - mobile bottom nav;
   - `Skeleton` / `EmptyState` / `ErrorBoundary`;
   - Radix under `ui/*` (select, dialog, tabs, dropdown, popover, tooltip, slider) with the current API.
4. `feat/web-dashboard-devices`:
   - dashboard: greeting/summary header, quick-control favourites, security status, climate tiles, meters;
   - devices: search/filters/list view;
   - device card redesign (primary value, signal bars, translated enums, segmented control/slider).
5. `feat/web-homes-plan`:
   - Plan | 3D tabs (`?view=`, 3D = "coming soon");
   - side panel with placed/unplaced devices;
   - Pointer Events drag, long-press, zoom/pan;
   - redesigned markers with live value chip;
   - quick-action popover;
   - i18n;
   - optimistic updates that revert on failure.
   - **The coordinate system is unchanged** (% of the 5:3 stage, `object-cover`).

Out of scope (follow-up specs):
- rules/reports/activity/access/login redesign;
- command palette;
- re-orderable widgets;
- rooms/zones;
- floor-plan upload;
- **3D view research**.

## Testing

- `vitest` is added to `web/` for pure logic:
  - style/mode resolution;
  - boot script logic;
  - select label lookup;
  - floor-plan coordinate maths;
  - device filtering;
  - optimistic place/move rollback.
- Types: `tsc -b`, `vite build`, `make verify`.
- Visual walk-through on the isolated local stack (never production).
