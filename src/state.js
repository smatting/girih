/**
 * state.js — Scene data model and undo/redo ring buffer
 */

import { worldVerts, worldEdges, aabb } from './tiles.js';

const UNDO_SIZE = 10;
const STORAGE_KEY = 'girih_scene_v1';

let _scene = {
  tiles: [],
  zOrder: [],
};

let _history = [];
let _historyIndex = -1;

// ── ID generation ─────────────────────────────────────────────────────────────
let _idCounter = 1;
export function newId() {
  return `i${_idCounter++}_${Math.random().toString(36).slice(2, 6)}`;
}

// ── Scene accessors ───────────────────────────────────────────────────────────
export function getScene() { return _scene; }
export function getTile(id) { return _scene.tiles.find(t => t.id === id); }
export function getTilesByGroup(gid) { return _scene.tiles.filter(t => t.groupId === gid); }
export function canUndo() { return _historyIndex > 0; }
export function canRedo() { return _historyIndex < _history.length - 1; }

export function makeTile(type, x, y, rotation = 0) {
  return {
    id: newId(),
    type,
    transform: { x, y, rotation },
    groupId: newId(),
  };
}

// ── History ───────────────────────────────────────────────────────────────────
function _snapshot() {
  return JSON.parse(JSON.stringify(_scene));
}

function _pushHistory() {
  _history = _history.slice(0, _historyIndex + 1);
  _history.push(_snapshot());
  if (_history.length > UNDO_SIZE) _history.shift();
  _historyIndex = _history.length - 1;
  _persist();
}

export function undo() {
  if (!canUndo()) return;
  _historyIndex--;
  _scene = JSON.parse(JSON.stringify(_history[_historyIndex]));
  _persist();
}

export function redo() {
  if (!canRedo()) return;
  _historyIndex++;
  _scene = JSON.parse(JSON.stringify(_history[_historyIndex]));
  _persist();
}

// ── Mutations ────────────────────────────────────────────────────────────────

export function addTile(tile) {
  _pushHistory();
  _scene.tiles.push(tile);
  _scene.zOrder.push(tile.id);
  _persist();
}

export function removeTile(id) {
  _pushHistory();
  _scene.tiles = _scene.tiles.filter(t => t.id !== id);
  _scene.zOrder = _scene.zOrder.filter(z => z !== id);
  _persist();
}

export function removeTiles(ids) {
  _pushHistory();
  const idSet = new Set(ids);
  _scene.tiles = _scene.tiles.filter(t => !idSet.has(t.id));
  _scene.zOrder = _scene.zOrder.filter(z => !idSet.has(z));
  _persist();
}

/** Move tiles (no undo push — caller should push before a drag starts) */
export function translateTiles(ids, dx, dy) {
  for (const id of ids) {
    const t = getTile(id);
    if (t) { t.transform.x += dx; t.transform.y += dy; }
  }
  _persist();
}

/** Rotate tiles around world point (cx, cy) by deltaAngle degrees */
export function rotateTilesAround(ids, cx, cy, dAngleDeg) {
  const r = dAngleDeg * Math.PI / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  for (const id of ids) {
    const t = getTile(id);
    if (!t) continue;
    const lx = t.transform.x - cx, ly = t.transform.y - cy;
    t.transform.x = cos * lx - sin * ly + cx;
    t.transform.y = sin * lx + cos * ly + cy;
    t.transform.rotation = ((t.transform.rotation + dAngleDeg) % 360 + 360) % 360;
  }
  _persist();
}

export function bringGroupToTop(groupId) {
  const ids = getTilesByGroup(groupId).map(t => t.id);
  _scene.zOrder = _scene.zOrder.filter(id => !ids.includes(id));
  _scene.zOrder.push(...ids);
}

export function pushHistoryAndBring(groupId) {
  _pushHistory();
  bringGroupToTop(groupId);
}

/**
 * Snap the moving group's active edge to the candidate edge.
 * Both edges are in world space: { a, b, tileId, edgeIndex }
 * Returns final offset applied (for animation).
 */
export function snapGroupToEdge(movingGroupId, activeEdge, candidateEdge) {
  _pushHistory();

  const movingTiles = getTilesByGroup(movingGroupId);
  const DEG_PER_RAD = 180 / Math.PI;

  // Direction vectors
  const aeDx = activeEdge.b.x - activeEdge.a.x;
  const aeDy = activeEdge.b.y - activeEdge.a.y;
  const ceDx = candidateEdge.b.x - candidateEdge.a.x;
  const ceDy = candidateEdge.b.y - candidateEdge.a.y;

  const angleActive = Math.atan2(aeDy, aeDx);
  // Target: candidate reversed
  const angleTarget = Math.atan2(-ceDy, -ceDx);
  let dAngle = angleTarget - angleActive;
  // Normalize to [-PI, PI]
  while (dAngle > Math.PI) dAngle -= 2 * Math.PI;
  while (dAngle < -Math.PI) dAngle += 2 * Math.PI;

  // Pivot: midpoint of active edge
  const pivotX = (activeEdge.a.x + activeEdge.b.x) / 2;
  const pivotY = (activeEdge.a.y + activeEdge.b.y) / 2;

  const cos = Math.cos(dAngle), sin = Math.sin(dAngle);
  const dAngleDeg = dAngle * DEG_PER_RAD;

  for (const t of movingTiles) {
    const lx = t.transform.x - pivotX, ly = t.transform.y - pivotY;
    t.transform.x = cos * lx - sin * ly + pivotX;
    t.transform.y = sin * lx + cos * ly + pivotY;
    t.transform.rotation = ((t.transform.rotation + dAngleDeg) % 360 + 360) % 360;
  }

  // Recompute active edge world position after rotation
  const activeTile = getTile(activeEdge.tileId);
  const newWE = worldEdges(activeTile)[activeEdge.edgeIndex];

  // Translation
  const candMidX = (candidateEdge.a.x + candidateEdge.b.x) / 2;
  const candMidY = (candidateEdge.a.y + candidateEdge.b.y) / 2;
  const newMidX = (newWE.a.x + newWE.b.x) / 2;
  const newMidY = (newWE.a.y + newWE.b.y) / 2;
  const tx = candMidX - newMidX, ty = candMidY - newMidY;

  for (const t of movingTiles) {
    t.transform.x += tx;
    t.transform.y += ty;
  }

  // Merge groups
  const candidateTile = getTile(candidateEdge.tileId);
  const targetGroupId = candidateTile.groupId;
  for (const t of movingTiles) {
    t.groupId = targetGroupId;
  }

  bringGroupToTop(targetGroupId);
  _persist();
  return { tx, ty };
}

export function assignNewGroup(ids) {
  _pushHistory();
  const gid = newId();
  for (const id of ids) {
    const t = getTile(id);
    if (t) t.groupId = gid;
  }
  _persist();
}

export function cloneTiles(ids, offsetX, offsetY) {
  _pushHistory();
  const newGroupId = newId();
  const cloned = [];
  for (const id of ids) {
    const src = getTile(id);
    if (!src) continue;
    const nt = {
      id: newId(),
      type: src.type,
      transform: { x: src.transform.x + offsetX, y: src.transform.y + offsetY, rotation: src.transform.rotation },
      groupId: newGroupId,
    };
    _scene.tiles.push(nt);
    _scene.zOrder.push(nt.id);
    cloned.push(nt);
  }
  _persist();
  return cloned;
}

/**
 * Get the bounding box center for a group.
 */
export function groupBBoxCenter(groupId) {
  const tiles = getTilesByGroup(groupId);
  if (tiles.length === 0) return { x: 0, y: 0 };
  const allPts = tiles.flatMap(t => worldVerts(t));
  const box = aabb(allPts);
  return { x: box.cx, y: box.cy };
}

// ── Persistence ───────────────────────────────────────────────────────────────
function _persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(_scene)); } catch (e) {}
}

export function loadScene() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      _scene = JSON.parse(raw);
      for (const t of _scene.tiles) {
        if (t.transform.rotation == null) t.transform.rotation = 0;
      }
    }
  } catch (e) {
    _scene = { tiles: [], zOrder: [] };
  }
  _history = [_snapshot()];
  _historyIndex = 0;
}
