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

## Addendum: from the device list to the plan (2026-12-04)

Asked by the user the same day, with screenshots of the image plan: picking
a device in the list should play "una pequeña animación en el mapa" when the
device is placed, and each row should have an icon at its right that opens
the device's details straight from the list.

- **Rings:** picking a placed device in the list makes two rings spread from
  its marker, about 2 s, in the three views:
  - image plan;
  - plan drawn from 3D;
  - 3D, once the camera has centred it.

  The rings sit behind the marker's badge. With reduced motion they only
  fade, without moving.

- **Details button:** every row ends with a `›` button that opens the
  device's details in the panel. Placed or not, and also in the 3D room card.
  Its label is "Ver los detalles de {name}" and its tooltip says "Detalles".
  If the device is on the plan, its marker rings too.
- **Focus:** closing details opened from a row puts focus back on that row's
  `›`. Opened from a marker, focus goes back to the marker as before.
  - **Image plan:** the list stays mounted behind the details, so its search
    is still there.
  - **3D:** details opened from a room card go back to the card.
- **Acceptance:**
  - a unit test of the ping counter (`web/src/lib/marker-ping.test.ts`);
  - a harness check of the three views:
    - rings appear and are gone after 3 s;
    - focus comes back to the row, by mouse and keyboard;
    - the search is kept;
    - from a marker, focus goes back to the marker;
    - the 3D room card round trip;
    - reduced motion uses `locate-fade`;
  - `make verify` green; ESLint still at 126 problems.

## Addendum: full screen that fits the screen (2026-12-04)

Asked by the user with screenshots of the 3D view in full screen. The house
overflowed the screen, with the panel open and folded alike, and the title
row took room for nothing. In the user's words: "quitar el nombre de la casa
y la navegación para ahorrar espacio arriba", "el área donde se muestra la
casa debe ajustarse al alto de la pantalla siempre con lista compacta o
extendida", and "piensa cómo mejorar la experiencia de usuario".

- **A compact top in full screen:**
  - The back arrow, the home's name and its description hide.
  - The exit button moves to the right of the Plan / 3D tabs, so both sit on
    one row.
  - Leaving the page still ends full screen; the page owns that now, not the
    button, which moves between rows.
- **The view fits the screen height** from `lg` up, in full screen and out
  of it, with the panel open or folded:
  - **The page:** it takes the window's height minus the layout's padding;
    the tabs' content takes what is left.
  - **3D:** the canvas grows to fill the space under its toolbars, at least
    20 rem; the camera already re-frames the house when the canvas changes
    size.
  - **Plans:** the image plan (5:3) and the plan drawn from 3D keep their
    proportions. Each fits inside the space, the largest that fits, centred
    (CSS container units).
  - **The side panel:** it takes the full height beside the view and
    scrolls inside, with room at its end so the chat button never hides its
    last row.
  - **Small screens:** below `lg` nothing changes. The view keeps its
    proportions and the panel sits under it.
- **Kept on purpose:** the floating AI chat stays in full screen. Talking to
  the home while looking at it is a use of full screen.
- **Acceptance:** harness screenshots at 1920×1080 and 1366×768, 3D and both
  plans, panel open and folded, in and out of full screen:
  - the page never scrolls;
  - the canvas ends above the window's bottom;
  - the top row in full screen holds only the tabs and the exit button.

  Plus `make verify` green and no new ESLint problems.
