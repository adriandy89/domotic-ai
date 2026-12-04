# Spec: a collapsible side panel and full screen for a home's page

Asked by the user on 2026-12-04, with a screenshot of `/homes/:id` (floor plan
tab, dark theme). In the user's words: the right side panel should "contraer y
expandir lateral", and a full-screen icon at the top right should put "esta
página en pantalla completa". The left menu stays as it is: it already
collapses to icons.

## Problem

- **The right panel always takes room.** On `/homes/:id`, the panel takes
  20–24 rem on wide screens in all three views:
  - plan from an image (`web/src/components/map/HomeMap.tsx`);
  - plan drawn from 3D (`web/src/components/map/DerivedPlan.tsx`);
  - 3D (`web/src/components/home3d/Home3DViewer.tsx`).

  It holds the device list, device details, the room card and the editor's
  tools. Nothing can fold it away to give the plan the whole width.

- **There is no full screen.** The ⛶ button in the plan toolbar resets the
  zoom ("fit"). The app menu, the page padding and the mobile bars always
  stay on screen.

## Solution

1. **Collapsible panel**, in the three views, from `lg` up. Below `lg` the
   panel already sits under the plan.
   - **Handle:** a round handle on the panel's left edge folds it. A thin rail
     with the same handle reopens it, and the plan takes the freed width.
   - **Memory:** the choice is remembered on this device (`localStorage`) and
     shared by the three views.
   - **Reopening:** the panel opens again by itself when something it holds is
     asked for:
     - a device's details;
     - a room's card;
     - entering an editing mode, whose tools live there.
   - **Accessibility:** the handle is a button with `aria-expanded`,
     `aria-controls` and a label.
2. **Page full screen**, from an icon button at the right of the home's
   title row (enter or leave).
   - **What it shows:** the browser goes full screen (Fullscreen API on the
     document, so menus, dialogs and tooltips still show). The app menu, the
     mobile header and the mobile tab bar hide, and the page loses its width
     cap and most of its padding.
   - **Leaving:** `Esc` (the browser leaves full screen) or the same button.
     Leaving the page leaves full screen too.
   - **Fallback:** where the browser has no full screen (iPhone Safari) or
     refuses it, the page still hides the menus and bars. Only the button
     leaves that mode.

## Scope

- **In scope:** web only, so i18n (en/es/fr) and unit tests for the store
  and the full-screen logic.
- **Out of scope:** the left menu, which already collapses. Full screen on
  other pages.

## Acceptance

- **Unit tests:**
  - the panel preference is a boolean and an unknown stored value means
    expanded;
  - entering full screen asks the browser and still hides the chrome when it
    cannot;
  - `Esc` (the browser leaving full screen) ends it;
  - leaving ends it.
- **Screenshots (harness):**
  - the panel open and folded in the three views;
  - the page in full screen, light and dark, at 390 px.
- **`make verify`** green; no new ESLint problems.
