# Girih — Specification

## Overview

A personal web app for composing patterns using the five classical girih tiles on an infinite canvas. Designed primarily for **iPad**, with touch gestures as a first-class interaction. The app should feel beautiful and fluid — not a desktop tool ported to touch, but a native tactile experience.

---

## Girih Tiles

There are five tile types. All tiles share the same edge length. Angles are multiples of 36°.

| Tile | Sides | Interior Angles |
|---|---|---|
| Decagon | 10 | all 144° |
| Pentagon | 5 | all 108° |
| Elongated Hexagon | 6 | 72°, 144°, 144°, 72°, 144°, 144° |
| Rhombus | 4 | 72°, 108°, 72°, 108° |
| Bow-tie | 6 | 72°, 72°, 216°, 72°, 72°, 216° |

Because all sides are equal length, any edge of any tile can snap to any edge of any other tile.



---

## Data Model

### Tile

```
{
  id: string,
  type: 'decagon' | 'pentagon' | 'elongated-hexagon' | 'rhombus' | 'bow-tie',
  transform: DOMMatrix,  // 2D affine matrix (rotation + translation only; no scale or shear)
  groupId: string
}
```

- Each tile type has a canonical definition: a list of vertices in **local space**, with the tile's geometric center at the origin `(0, 0)`. The identity matrix places the tile centered at the scene origin, unrotated.
- `transform` is a standard 2D affine matrix mapping local space to world space. Only rotation and translation components are used — no scale or shear.
- World-space vertex positions are computed by applying `transform` to each local vertex.
- Snapping writes directly into `transform`.

### Group

- A group is a set of tiles sharing the same `groupId`.
- Groups have no transform of their own — they are a logical concept only.
- Every tile always belongs to exactly one group. When a tile is first placed, it is assigned a new unique `groupId` of its own — a group of one.
- When a group is moved or rotated, the transform of each member tile is updated individually.
- A tile's absolute vertex positions on the canvas are fully determined by its `type` and `transform` alone. The identity transform (`x: 0, y: 0, rotation: 0`) places a tile unrotated at the scene origin.
- A group's **bounding box** is the axis-aligned bounding box of all world-space vertices of all its member tiles. The **bounding box center** is used as the pivot point for group rotation. The bounding box is a derived/computed value — not stored in the data model — and is recomputed whenever needed.



---

## Canvas

- **Infinite canvas** with pan (drag background) and zoom (scroll / pinch).
- **Background:** Sparse, lightly dotted noise pattern.
  - Canvas is divided into a rectangular grid of background tiles.
  - Each background tile's dot pattern is generated from a seeded RNG, seeded by `(tileX, tileY)` coordinates.
  - This makes the background infinite, reproducible, and memory-free.
- No explicit grid lines or snap guides on the canvas.

---

## Sidebar

- Displays all five tile types as draggable thumbnails.
- Dragging a tile from the sidebar onto the canvas places a new instance at the drop position.
- No auto-snapping on placement — the tile lands wherever it is dropped.

---

## Top Bar

All action buttons live in the top bar. Buttons shown depend on the current interaction state:

| State | Visible buttons |
|---|---|
| Nothing selected | Multiselect, Undo, Redo |
| Tile selected (normal mode) | Deselect, Delete, Multiselect, Undo, Redo |
| Edge active (snap mode) | Deselect, Undo, Redo |
| Multiselect mode | Deselect, Group, Clone, Separate, Undo, Redo |

---

## Z-Order

- Every action that affects a tile (place, move, rotate, snap, clone) brings that tile (or group) to the top of the z-order.
- "Last touched" is always on top.

---

## Undo / Redo

- A **ring buffer** stores snapshots of the entire scene state.
- Undo restores the previous snapshot; Redo moves forward.
- Buffer size: **10 states**.
- Simple and brute-force — no action-level diffing.

---

## Snapping Mechanic

Snapping is **manual and explicit**:

1. The user first **selects a tile** (click/tap). A tile must be selected before any of its edges can be activated.
2. The user **clicks/taps on an edge** of the selected tile to designate it as the active snapping edge.
3. When an edge is activated, a **KD tree of all vertex positions** (from tiles not in the same group) is built. This is used for fast nearest-neighbour lookup throughout the snap session.
4. The **closest candidate edge** is found: for each edge on tiles outside the group, pair its endpoints optimally with the active edge's endpoints and compute `max(dist(A1, B1), dist(A2, B2))`. The edge with the lowest score wins.
5. The UI visualises the match:
   - Lines are drawn between the paired vertex pairs.
   - **Two discs** are drawn around the two vertices of the nearest candidate edge. Tapping either disc confirms the snap.
6. While the active edge is highlighted, the nearest candidate is **re-evaluated live** on every transformation of the selected tile (move or rotate). The KD tree is not rebuilt — only the candidate lookup is repeated.
7. On snap confirmation (tap on a disc), **the group of the tile whose edge is active moves** — it is rotated and translated so its active edge becomes coincident with the candidate edge. The candidate tile (and its group) stays stationary.
8. The movement is shown as a **smooth animation** of all tiles in the moving group travelling to their new positions.
9. The resulting transforms are saved to each moved tile's data model.
10. The two groups are merged: the moving group is subsumed into the stationary group. All tiles of the moving group receive the stationary group's `groupId`. The moving group ceases to exist.

---

## Multiselect Mode

- Toggled via the **Multiselect button** in the top bar.
- In multiselect mode, tapping/clicking individual tiles adds or removes them from the current selection.
- **Double-tap/click** on a tile selects all tiles sharing its `groupId` in one action.
- Once tiles are selected, the following actions are available:
  - **Group:** All selected tiles are assigned the same new `groupId`. Merges across existing groups if needed. Groups need not be geometrically connected — that's acceptable.
  - **Clone into new group:** Creates a deep copy of all selected tiles with new IDs and a new shared `groupId`. The cloned group is nudged by a tunable offset (default: 1.0 × edge length) so it's immediately visible. The original tiles are unaffected.
  - **Separate:** Each selected tile is assigned a new unique `groupId`, making it a group of one.
- Exiting multiselect mode deselects everything and returns to normal interaction.

---

## Pointer Behaviour & Controls

Controls behave differently depending on whether a tile is selected:

### No tile selected
- **Drag** anywhere → pans the canvas.
- **Scroll / pinch** → zooms the canvas.
- **Click/tap a tile** → selects it (and its group).

### Tile selected
- **Drag over the selected tile/group** → moves the group. All tiles' `transform.x/y` are updated.
- **Drag outside the selected tile/group** → rotates the group around its bounding box center.
  - On mousedown/touchstart, the angle from the bounding box center to the pointer is recorded as the reference angle.
  - As the pointer moves, the delta between the current angle and the reference angle is applied incrementally. No jump at drag start.
  - Each tile's `transform.rotation` and `transform.x/y` are updated accordingly.
- **Scroll / pinch** → zooms the canvas (same as when nothing is selected).
- **Click/tap an edge** → activates that edge for snapping (enters snap mode).
- **Click/tap another tile** → switches selection to that tile.

No scaling or mirroring.

---

## Deletion

- A tile can be deleted individually via the **Delete button** in the top bar.
- The tile is removed from the scene. Its `groupId` is discarded with it.
- Remaining tiles in the old group keep their `groupId` unchanged.

---

## Visual Design

### Tile Appearance

- Each tile type has a distinct fill color drawn from the **Solarized palette** (base colors: yellow, orange, red, magenta, violet, blue, cyan, green).
- Color intensity is controlled by a single global **intensity constant** in the code (0.0–1.0, default 1.0).
  - At 0.0: all tiles render as pure white.
  - At 1.0: full Solarized color.
  - Interpolation is linear between white and the Solarized color.
- Visible stroke/outline on all tiles.


### Selection & Snapping Feedback

- Selected tile (or group): highlighted with a **thicker or colored outline**.
- Active snapping edge: visually distinct (e.g. colored highlight on that edge).
- Candidate snap edge on another tile: highlighted similarly.
- Paired vertex connections: drawn as lines between the two edges' vertex pairs while previewing a snap.

---

## Persistence

- Canvas state is **automatically saved to `localStorage`** on every change.
- State is restored on page load.
- Export functionality is deferred to a future iteration.

---

## Platform & UX Principles

- **Primary target:** iPad (Safari). Mouse/trackpad on desktop is supported but secondary.
- Touch gestures are first-class: all interactions must work comfortably with fingers, not just a stylus or mouse.
- UI elements (buttons, discs, hit targets) must be large enough for reliable finger taps — minimum ~44pt touch targets.
- The visual design should be beautiful and considered: clean typography, generous spacing, subtle shadows or blur where appropriate.
- Animations (snap, placement) should feel smooth and physical — not instant, not sluggish.

---

## Tech Stack

| Concern | Choice |
|---|---|
| Build tool | Vite |
| Language | ES6 (plain JavaScript, no TypeScript) |
| Rendering | Konva.js |
| Styling | TBD (minimal, clean) |
| Storage | localStorage |

---

## Out of Scope (for now)

- Export (SVG, PNG, JSON)
- Multiple canvases / scenes
- Girih line patterns (decorative interior lines)
- Tile color customization
- Collaborative / multi-user features
- Mobile-first design (though pinch zoom should work)
