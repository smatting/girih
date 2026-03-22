/**
 * state.js — Project-based scene data model with undo/redo
 */

import { worldVerts, worldEdges, aabb } from './tiles.js';

const UNDO_SIZE = 10;
const STORAGE_KEY = 'girih_projects_v1';

// ── UUID generation ───────────────────────────────────────────────────────────
function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

// ── ID generation ─────────────────────────────────────────────────────────
let _idCounter = 1;
export function newId() {
  return `i${_idCounter++}_${Math.random().toString(36).slice(2, 6)}`;
}

// ── Project structure ─────────────────────────────────────────────────────
let _projects = new Map(); // Map<projectId, Project>
let _activeProjectId = null;

// Project = { id, name, scene, history, historyIndex }

let _scene = { tiles: [], zOrder: [] };
let _history = [];
let _historyIndex = -1;
let _viewTransform = { x: 0, y: 0, scale: 1 };

// ── Project creation & management ─────────────────────────────────────────
export function createProject(name = 'Untitled Project') {
  const id = generateUUID();
  const project = {
    id,
    name,
    scene: { tiles: [], zOrder: [] },
    history: [{ tiles: [], zOrder: [] }],
    historyIndex: 0,
    viewTransform: { x: 0, y: 0, scale: 1 },
  };
  _projects.set(id, project);
  _persist();
  return id;
}

export function getProjects() {
  return Array.from(_projects.values()).map(p => ({ id: p.id, name: p.name }));
}

export function renameProject(projectId, newName) {
  const project = _projects.get(projectId);
  if (project) {
    project.name = newName;
    _persist();
  }
}

export function deleteProject(projectId) {
  if (_projects.size <= 1) return; // Keep at least one project
  _projects.delete(projectId);
  if (_activeProjectId === projectId) {
    _activeProjectId = _projects.keys().next().value;
    _loadActiveProject();
  }
  _persist();
}

export function switchProject(projectId) {
  if (!_projects.has(projectId)) return;
  if (_activeProjectId === projectId) return;

  // Save current project state
  if (_activeProjectId) {
    const current = _projects.get(_activeProjectId);
    current.scene = _scene;
    current.history = _history;
    current.historyIndex = _historyIndex;
    current.viewTransform = _viewTransform;
  }

  // Switch to new project and clear history
  _activeProjectId = projectId;
  _loadActiveProject();
  _persist();
}

function _loadActiveProject() {
  if (!_activeProjectId || !_projects.has(_activeProjectId)) {
    if (_projects.size === 0) {
      // Create default project if none exist
      _activeProjectId = createProject('Default Project');
    } else {
      _activeProjectId = _projects.keys().next().value;
    }
  }

  const project = _projects.get(_activeProjectId);
  _scene = JSON.parse(JSON.stringify(project.scene));
  _history = JSON.parse(JSON.stringify(project.history));
  _historyIndex = project.historyIndex;
  _viewTransform = project.viewTransform ? { ...project.viewTransform } : { x: 0, y: 0, scale: 1 };
}

export function getActiveProjectId() {
  return _activeProjectId;
}

export function getActiveProjectName() {
  const project = _projects.get(_activeProjectId);
  return project ? project.name : 'Unknown';
}

// ── Scene accessors ───────────────────────────────────────────────────────────
export function getScene() { return _scene; }
export function getTile(id) { return _scene.tiles.find(t => t.id === id); }
export function getTilesByGroup(gid) { return _scene.tiles.filter(t => t.groupId === gid); }
export function canUndo() { return _historyIndex > 0; }
export function canRedo() { return _historyIndex < _history.length - 1; }
export function getViewTransform() { return { ..._viewTransform }; }
export function setViewTransform(vt) { _viewTransform = { ...vt }; _persist(); }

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

// ── Mutations ────────────────────────────────────────────────────────────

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
export function rotateTilesAround(ids, cx, cy, deltaAngle) {
  for (const id of ids) {
    const t = getTile(id);
    if (t) {
      const c = Math.cos(deltaAngle * Math.PI / 180);
      const s = Math.sin(deltaAngle * Math.PI / 180);
      const x = t.transform.x - cx, y = t.transform.y - cy;
      t.transform.x = cx + x * c - y * s;
      t.transform.y = cy + x * s + y * c;
      t.transform.rotation += deltaAngle;
    }
  }
  _persist();
}

export function bringGroupToTop(groupId) {
  _pushHistory();
  const gTiles = getTilesByGroup(groupId);
  const gIds = new Set(gTiles.map(t => t.id));
  _scene.zOrder = _scene.zOrder.filter(z => !gIds.has(z)).concat([...gIds]);
  _persist();
}

export function pushHistoryAndBring(groupId) {
  _pushHistory();
  bringGroupToTop(groupId);
}

export function snapGroupToEdge(movingGroupId, activeEdge, candidateEdge) {
  _pushHistory();

  const movingTiles = getTilesByGroup(movingGroupId);
  const DEG_PER_RAD = 180 / Math.PI;

  // Direction vectors (normalized)
  const aeDx = activeEdge.b.x - activeEdge.a.x;
  const aeDy = activeEdge.b.y - activeEdge.a.y;
  const aeLen = Math.sqrt(aeDx * aeDx + aeDy * aeDy);
  const aeNx = aeLen > 0 ? aeDx / aeLen : 1;
  const aeNy = aeLen > 0 ? aeDy / aeLen : 0;

  const ceDx = candidateEdge.b.x - candidateEdge.a.x;
  const ceDy = candidateEdge.b.y - candidateEdge.a.y;
  const ceLen = Math.sqrt(ceDx * ceDx + ceDy * ceDy);
  const ceNx = ceLen > 0 ? ceDx / ceLen : 1;
  const ceNy = ceLen > 0 ? ceDy / ceLen : 0;

  // We want to align activeEdge with candidateEdge reversed
  // Reversed candidate: (-ceNx, -ceNy)
  // Calculate angle between activeEdge and reversed candidate using atan2(cross, dot)
  const dot = aeNx * (-ceNx) + aeNy * (-ceNy);
  const cross = aeNx * (-ceNy) - aeNy * (-ceNx);
  let dAngle = Math.atan2(cross, dot);
  // dAngle is already in [-PI, PI] from atan2

  // Convert to degrees
  let dAngleDeg = dAngle * DEG_PER_RAD;

  // Normalize to [-180, 180] to always pick the shortest rotation
  while (dAngleDeg > 180) dAngleDeg -= 360;
  while (dAngleDeg < -180) dAngleDeg += 360;
  dAngle = dAngleDeg / DEG_PER_RAD;

  // Only rotate if angle difference is significant (> 0.001 radians ≈ 0.057°)
  const ANGLE_TOLERANCE = 0.001;
  if (Math.abs(dAngle) > ANGLE_TOLERANCE) {
    // Pivot: midpoint of active edge
    const pivotX = (activeEdge.a.x + activeEdge.b.x) / 2;
    const pivotY = (activeEdge.a.y + activeEdge.b.y) / 2;

    const cos = Math.cos(dAngle), sin = Math.sin(dAngle);

    for (const t of movingTiles) {
      const lx = t.transform.x - pivotX, ly = t.transform.y - pivotY;
      t.transform.x = cos * lx - sin * ly + pivotX;
      t.transform.y = sin * lx + cos * ly + pivotY;
      t.transform.rotation = ((t.transform.rotation + dAngleDeg) % 360 + 360) % 360;
    }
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
  const candTile = getTile(candidateEdge.tileId);
  const newGroupId = candTile.groupId;
  for (const t of movingTiles) t.groupId = newGroupId;
  _persist();
}

export function assignNewGroup(ids) {
  _pushHistory();
  const newGroupId = newId();
  for (const id of ids) {
    const t = getTile(id);
    if (t) t.groupId = newGroupId;
  }
  _persist();
}

export function cloneTiles(ids, offsetX, offsetY) {
  _pushHistory();
  const newGroupId = newId();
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
  }
  _persist();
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
  try {
    // Save current project state to the project object before serializing
    if (_activeProjectId) {
      const project = _projects.get(_activeProjectId);
      if (project) {
        project.scene = _scene;
        project.history = _history;
        project.historyIndex = _historyIndex;
        project.viewTransform = _viewTransform;
      }
    }

    // Save all projects to storage
    const data = {
      projects: Array.from(_projects.values()),
      activeProjectId: _activeProjectId,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {}
}

export function loadScene() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      _projects.clear();
      for (const project of data.projects || []) {
        _projects.set(project.id, project);
      }
      _activeProjectId = data.activeProjectId;
    }

    // Ensure we have at least one project
    if (_projects.size === 0) {
      _activeProjectId = createProject('Default Project');
    } else if (!_activeProjectId) {
      _activeProjectId = _projects.keys().next().value;
    }

    _loadActiveProject();

    // Migrate old format if needed
    for (const t of _scene.tiles) {
      if (t.transform.rotation == null) t.transform.rotation = 0;
    }
  } catch (e) {
    _projects.clear();
    _activeProjectId = createProject('Default Project');
    _loadActiveProject();
  }
}

// ── Export/Import ──────────────────────────────────────────────────────────
export function exportSceneData() {
  const project = _projects.get(_activeProjectId);
  return {
    tiles: _scene.tiles,
    zOrder: _scene.zOrder,
    history: _history,
    meta: {
      projectId: _activeProjectId,
      projectName: project ? project.name : 'Unknown',
      version: 1,
    },
  };
}

export function importSceneData(data, legacyName = null) {
  // Check if it's the new format with meta field and valid projectId
  if (data.meta && data.meta.projectId) {
    // Import as new project with existing ID
    const importedProject = {
      id: data.meta.projectId,
      name: data.meta.projectName || 'Imported Project',
      scene: { tiles: data.tiles || [], zOrder: data.zOrder || [] },
      history: data.history ? [{ tiles: [], zOrder: [] }, ...data.history] : [{ tiles: data.tiles || [], zOrder: data.zOrder || [] }],
      historyIndex: 0,
    };
    _projects.set(importedProject.id, importedProject);
    _activeProjectId = importedProject.id;
  } else {
    // Legacy format (no meta or no projectId) - create new project with unique ID
    const importedProject = {
      id: generateUUID(),
      name: legacyName || 'Imported Project',
      scene: { tiles: data.tiles || [], zOrder: data.zOrder || [] },
      history: data.history ? [{ tiles: [], zOrder: [] }, ...data.history] : [{ tiles: data.tiles || [], zOrder: data.zOrder || [] }],
      historyIndex: 0,
    };
    _projects.set(importedProject.id, importedProject);
    _activeProjectId = importedProject.id;
  }

  _loadActiveProject();
  _persist();
}
