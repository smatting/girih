/**
 * canvas.js — Konva rendering and interaction engine
 */

import Konva from 'konva';
import {
  TILE_DEFS, TILE_COLORS, EDGE_LENGTH, COLOR_INTENSITY,
  worldVerts, worldEdges, blendColor, localGirihLines,
} from './tiles.js';
import {
  getScene, getTile, getTilesByGroup, makeTile,
  addTile, removeTile, translateTiles, rotateTilesAround,
  bringGroupToTop, pushHistoryAndBring,
  snapGroupToEdge, groupBBoxCenter,
  undo, redo, canUndo, canRedo, assignNewGroup, removeTiles, cloneTiles,
  exportSceneData, importSceneData,
  createProject, getProjects, switchProject, deleteProject, renameProject,
  getActiveProjectId, getActiveProjectName, getViewTransform, setViewTransform,
} from './state.js';
import { KDTree } from './kdtree.js';

// ── Constants ─────────────────────────────────────────────────────────────────
const SNAP_DISC_RADIUS = 18;
const EDGE_HIT_DIST = 20;      // px from edge midpoint to register an edge tap
const ANIM_DURATION = 0.3;     // seconds for snap animation

// ── State ────────────────────────────────────────────────────────────────────
let _stage = null;
let _bgLayer = null;
let _tileLayer = null;
let _uiGroup = null;   // snap guides drawn directly on _tileLayer

let _selectedGroupId = null;
let _activeEdge = null;       // { tileId, edgeIndex, worldEdge: {a,b} }
let _candidateEdge = null;    // same shape

let _snapKDTree = null;
let _snapVertexPool = null;   // all vertices from non-moving-group tiles

let _multiselect = false;
let _multiIds = new Set();

let _showGirih = true;
let _showTiles = true;

// Interaction state
let _interactMode = 'idle'; // idle | dragging-tile | rotating | dragging-canvas
let _dragStart = null;
let _rotateRef = null;      // reference angle for rotation
let _rotatePivot = null;
let _didMove = false;

let _onStateChange = null;  // callback to update topbar

// ── Init ──────────────────────────────────────────────────────────────────────
export function initCanvas(containerId, onStateChange) {
  _onStateChange = onStateChange;

  const container = document.getElementById(containerId);
  const w = container.clientWidth;
  const h = container.clientHeight;

  _stage = new Konva.Stage({ container: containerId, width: w, height: h });

  _bgLayer = new Konva.Layer({ listening: false });
  _tileLayer = new Konva.Layer();

  _stage.add(_bgLayer);
  _stage.add(_tileLayer);

  // UI group lives at the top of tileLayer — same coordinate space as tiles
  _uiGroup = new Konva.Group({ listening: false, name: 'ui' });
  _tileLayer.add(_uiGroup);

  // Center viewport
  _stage.x(w / 2);
  _stage.y(h / 2);

  _renderScene();
  _restoreViewTransform();
  _bindEvents();

  // Handle resize
  window.addEventListener('resize', () => {
    _stage.width(container.clientWidth);
    _stage.height(container.clientHeight);
  });

  // Expose drop handler
  container.addEventListener('drop-tile', (e) => {
    const { type, clientX, clientY } = e.detail;
    _placeTileAtClient(type, clientX, clientY);
  });
}

// ── Background ────────────────────────────────────────────────────────────────
const BG_TILE_SIZE = 200;

function _seededRand(seed) {
  // Simple LCG
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) & 0xffffffff;
    return (s >>> 0) / 0xffffffff;
  };
}

function _drawBackground() {
  _bgLayer.destroyChildren();
  const w = _stage.width(), h = _stage.height();
  // Draw enough tiles to fill at 1x (bg doesn't transform with stage)
  const cols = Math.ceil(w / BG_TILE_SIZE) + 2;
  const rows = Math.ceil(h / BG_TILE_SIZE) + 2;

  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const seed = (tx * 73856093) ^ (ty * 19349663);
      const rng = _seededRand(seed);
      const dotsPerTile = 8;
      for (let d = 0; d < dotsPerTile; d++) {
        const x = tx * BG_TILE_SIZE + rng() * BG_TILE_SIZE;
        const y = ty * BG_TILE_SIZE + rng() * BG_TILE_SIZE;
        const dot = new Konva.Circle({
          x, y, radius: 1,
          fill: 'rgba(255,255,255,0.1)',
          listening: false,
        });
        _bgLayer.add(dot);
      }
    }
  }
  _bgLayer.batchDraw();
}

// ── Scene rendering ───────────────────────────────────────────────────────────
const _tileNodes = new Map(); // tileId -> Konva.Group

export function renderScene() { _renderScene(); }

function _renderScene() {
  const scene = getScene();
  const existingIds = new Set(_tileNodes.keys());
  const sceneIds = new Set(scene.tiles.map(t => t.id));

  // Remove deleted tiles
  for (const id of existingIds) {
    if (!sceneIds.has(id)) {
      _tileNodes.get(id)?.destroy();
      _tileNodes.delete(id);
    }
  }

  // Add or update tiles in z-order
  for (const id of scene.zOrder) {
    const tile = getTile(id);
    if (!tile) continue;
    if (!_tileNodes.has(id)) {
      const node = _createTileNode(tile);
      _tileLayer.add(node);
      _tileNodes.set(id, node);
    }
    _updateTileNode(tile);
  }

  // Z-order
  for (const id of scene.zOrder) {
    _tileNodes.get(id)?.moveToTop();
  }

  _applyVisibility();
  _renderUI();
  _tileLayer.batchDraw();
}

// ── Bézier helpers ────────────────────────────────────────────────────────────

// De Casteljau subdivision of a quadratic Bézier (a, p, b) at parameter t.
function _bezierSubdivide(a, p, b, t) {
  const m1 = { x: a.x + t * (p.x - a.x), y: a.y + t * (p.y - a.y) };
  const m2 = { x: p.x + t * (b.x - p.x), y: p.y + t * (b.y - p.y) };
  const mid = { x: m1.x + t * (m2.x - m1.x), y: m1.y + t * (m2.y - m1.y) };
  return {
    left:  { a, p: m1, b: mid },
    right: { a: mid, p: m2, b },
  };
}

// Evaluate a quadratic Bézier at parameter t.
function _bezierPoint(a, p, b, t) {
  const s = 1 - t;
  return { x: s*s*a.x + 2*s*t*p.x + t*t*b.x, y: s*s*a.y + 2*s*t*p.y + t*t*b.y };
}

// Ternary search for the t on Bézier (a,p,b) closest to 2D point pt.
function _bezierClosestT(a, p, b, pt) {
  let lo = 0, hi = 1;
  for (let k = 0; k < 25; k++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    const q1 = _bezierPoint(a, p, b, m1), q2 = _bezierPoint(a, p, b, m2);
    const d1 = (q1.x - pt.x) ** 2 + (q1.y - pt.y) ** 2;
    const d2 = (q2.x - pt.x) ** 2 + (q2.y - pt.y) ** 2;
    if (d1 < d2) hi = m2; else lo = m1;
  }
  return (lo + hi) / 2;
}

// Extract the sub-curve of (a, p, b) for parameter range [tStart, tEnd].
function _bezierSlice(a, p, b, tStart, tEnd) {
  let seg = { a, p, b };
  if (tStart > 1e-9) {
    seg = _bezierSubdivide(seg.a, seg.p, seg.b, tStart).right;
    tEnd = (tEnd - tStart) / (1 - tStart);
  }
  if (tEnd < 1 - 1e-9) {
    seg = _bezierSubdivide(seg.a, seg.p, seg.b, tEnd).left;
  }
  return seg;
}

function _applyVisibility() {
  const girihStroke = _showTiles ? 'rgba(15,15,30,0.55)' : 'rgba(253,246,227,0.85)';
  for (const node of _tileNodes.values()) {
    node.findOne('.tile-shape')?.visible(_showTiles);
    for (const g of node.find('.girih-line')) {
      g.visible(_showGirih);
      g.stroke(girihStroke);
    }
  }
}

function _createTileNode(tile) {
  const def = TILE_DEFS[tile.type];
  const color = blendColor(TILE_COLORS[tile.type], COLOR_INTENSITY);
  const pts = def.verts.flatMap(v => [v.x, v.y]);

  const group = new Konva.Group({ id: tile.id });

  const shape = new Konva.Line({
    points: pts,
    closed: true,
    fill: color,
    stroke: 'rgba(15,15,30,0.7)',
    strokeWidth: 1.5,
    name: 'tile-shape',
    visible: _showTiles,
  });
  group.add(shape);

  // Girih lines (local space, transform with group)
  const girihStroke = _showTiles ? 'rgba(15,15,30,0.55)' : 'rgba(253,246,227,0.85)';
  const GIRIH_GAP = EDGE_LENGTH * 0.12;
  const GIRIH_CROSS_GAP = EDGE_LENGTH * 0.30;
  const lines = localGirihLines(tile.type);

  // Compute pairwise interior crossings using chord (a→b) approximation.
  // The line that reaches the crossing earlier (lower t) goes under.
  const underTs = lines.map(() => /** @type {number[]} */ ([]));
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const [ai, , bi] = lines[i];
      const [aj, , bj] = lines[j];
      const d1x = bi.x - ai.x, d1y = bi.y - ai.y;
      const d2x = bj.x - aj.x, d2y = bj.y - aj.y;
      const denom = d1x * d2y - d1y * d2x;
      if (Math.abs(denom) < 1e-9) continue;
      const dx = aj.x - ai.x, dy = aj.y - ai.y;
      const t1 = (dx * d2y - dy * d2x) / denom;
      const t2 = (dx * d1y - dy * d1x) / denom;
      const eps = 0.05; // ignore crossings too close to endpoints
      if (t1 < eps || t1 > 1 - eps || t2 < eps || t2 > 1 - eps) continue;
      // Iterate to find the true Bézier–Bézier crossing (not just chord crossing).
      // Each step projects onto one curve then the other; converges in 3–4 steps.
      const [, pi] = lines[i], [, pj] = lines[j];
      let pt = { x: ai.x + t1 * (bi.x - ai.x), y: ai.y + t1 * (bi.y - ai.y) };
      for (let r = 0; r < 4; r++) {
        const tir = _bezierClosestT(ai, pi, bi, pt);
        const tjr = _bezierClosestT(aj, pj, bj, pt);
        const qi = _bezierPoint(ai, pi, bi, tir);
        const qj = _bezierPoint(aj, pj, bj, tjr);
        pt = { x: (qi.x + qj.x) / 2, y: (qi.y + qj.y) / 2 };
      }
      const ti = _bezierClosestT(ai, pi, bi, pt);
      const tj = _bezierClosestT(aj, pj, bj, pt);
      if (ti < tj) underTs[i].push(ti);
      else         underTs[j].push(tj);
    }
  }

  for (let li = 0; li < lines.length; li++) {
    const [a, p, b] = lines[li];

    // Convert b-end edge-gap to t-space: tangent at t=1 is 2(b−p),
    // so stopping GIRIH_GAP coordinate-units short → tEnd = 1 − gap/(2|b−p|).
    const btdx = b.x - p.x, btdy = b.y - p.y;
    const btlen = Math.sqrt(btdx * btdx + btdy * btdy);
    const tEnd = btlen > 1e-9 ? Math.max(0.01, 1 - GIRIH_GAP / (2 * btlen)) : 0.99;

    // Interior crossing gap half-width in t-space (scaled by chord length).
    const chord = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
    const tGap = chord > 1e-9 ? GIRIH_CROSS_GAP / chord / 2 : 0.06;

    // Build visible intervals between gaps.
    const crossings = underTs[li].slice().sort((x, y) => x - y);
    const intervals = [];
    let tCur = 0;
    for (const tc of crossings) {
      const te = Math.min(tc - tGap, tEnd);
      if (te > tCur + 1e-6) intervals.push([tCur, te]);
      tCur = tc + tGap;
    }
    if (tEnd > tCur + 1e-6) intervals.push([tCur, tEnd]);

    for (const [ts, te] of intervals) {
      if (te <= ts + 1e-6) continue;
      const { a: sa, p: sp, b: sb } = _bezierSlice(a, p, b, ts, te);
      group.add(new Konva.Shape({
        sceneFunc(ctx, shape) {
          ctx.beginPath();
          ctx.moveTo(sa.x, sa.y);
          ctx.quadraticCurveTo(sp.x, sp.y, sb.x, sb.y);
          ctx.strokeShape(shape);
        },
        stroke: girihStroke,
        strokeWidth: EDGE_LENGTH * 0.06,
        lineCap: 'round',
        listening: false,
        name: 'girih-line',
        visible: _showGirih,
      }));
    }
  }

  // Edge hit areas (invisible)
  const edges = def.verts.map((v, i) => {
    const next = def.verts[(i + 1) % def.verts.length];
    return { a: v, b: next, mid: { x: (v.x + next.x) / 2, y: (v.y + next.y) / 2 } };
  });
  edges.forEach((e, i) => {
    const hit = new Konva.Line({
      points: [e.a.x, e.a.y, e.b.x, e.b.y],
      stroke: 'transparent',
      strokeWidth: EDGE_HIT_DIST * 2,
      name: `edge-${i}`,
      id: `${tile.id}:${i}`,
    });
    group.add(hit);
  });

  return group;
}

function _updateTileNode(tile) {
  const node = _tileNodes.get(tile.id);
  if (!node) return;
  node.x(tile.transform.x);
  node.y(tile.transform.y);
  node.rotation(tile.transform.rotation);

  // Update fill (in case intensity changed)
  let color = blendColor(TILE_COLORS[tile.type], COLOR_INTENSITY);
  const shape = node.findOne('.tile-shape');
  if (shape) {
    // Highlight
    const isSelected = _multiselect
      ? _multiIds.has(tile.id)
      : (tile.groupId === _selectedGroupId);

    // Apply white tint to selected tiles
    if (isSelected) {
      // Parse rgb and blend with white (70% white, 30% original)
      const match = color.match(/rgb\((\d+),(\d+),(\d+)\)/);
      if (match) {
        const r = Math.round(parseInt(match[1]) * 0.3 + 255 * 0.7);
        const g = Math.round(parseInt(match[2]) * 0.3 + 255 * 0.7);
        const b = Math.round(parseInt(match[3]) * 0.3 + 255 * 0.7);
        color = `rgb(${r},${g},${b})`;
      }
    }

    shape.fill(color);
    shape.stroke('rgba(15,15,30,0.7)');
    shape.strokeWidth(1.5);
  }
}

function _renderUI() {
  // Clear and redraw snap indicators directly in the tile layer's coordinate space
  _uiGroup.destroyChildren();

  if (_activeEdge) {
    _drawActiveEdge();
    if (_candidateEdge) {
      _drawCandidateEdge();
      _drawSnapGuides();
      _drawSnapDiscs();
    }
  }

  // Keep ui group on top of all tiles
  _uiGroup.moveToTop();
}

function _drawActiveEdge() {
  const tile = getTile(_activeEdge.tileId);
  if (!tile) return;
  const we = worldEdges(tile)[_activeEdge.edgeIndex];
  const sw = 4 / _stage.scaleX();

  _uiGroup.add(new Konva.Line({
    points: [we.a.x, we.a.y, we.b.x, we.b.y],
    stroke: '#fdf6e3',
    strokeWidth: sw,
    lineCap: 'round',
  }));
}

function _drawCandidateEdge() {
  const tile = getTile(_candidateEdge.tileId);
  if (!tile) return;
  const we = worldEdges(tile)[_candidateEdge.edgeIndex];
  const sw = 4 / _stage.scaleX();

  _uiGroup.add(new Konva.Line({
    points: [we.a.x, we.a.y, we.b.x, we.b.y],
    stroke: '#cb4b16',
    strokeWidth: sw,
    lineCap: 'round',
  }));
}

function _drawSnapGuides() {
  const activeTile = getTile(_activeEdge.tileId);
  const candTile = getTile(_candidateEdge.tileId);
  if (!activeTile || !candTile) return;

  const aeWE = worldEdges(activeTile)[_activeEdge.edgeIndex];
  const ceWE = worldEdges(candTile)[_candidateEdge.edgeIndex];

  const d1 = _dist2(aeWE.a, ceWE.a) + _dist2(aeWE.b, ceWE.b);
  const d2 = _dist2(aeWE.a, ceWE.b) + _dist2(aeWE.b, ceWE.a);
  const [p1a, p1b, p2a, p2b] = d1 <= d2
    ? [aeWE.a, ceWE.a, aeWE.b, ceWE.b]
    : [aeWE.a, ceWE.b, aeWE.b, ceWE.a];

  const sw = 1.5 / _stage.scaleX();
  const dash = 4 / _stage.scaleX();
  for (const [from, to] of [[p1a, p1b], [p2a, p2b]]) {
    _uiGroup.add(new Konva.Line({
      points: [from.x, from.y, to.x, to.y],
      stroke: 'rgba(255,200,100,0.7)',
      strokeWidth: sw,
      dash: [dash, dash],
    }));
  }
}

function _drawSnapDiscs() {
  const activeTile = getTile(_activeEdge.tileId);
  if (!activeTile) return;
  const aeWE = worldEdges(activeTile)[_activeEdge.edgeIndex];
  const r = SNAP_DISC_RADIUS / _stage.scaleX();
  const sw = 2 / _stage.scaleX();

  for (const pt of [aeWE.a, aeWE.b]) {
    _uiGroup.add(new Konva.Circle({
      x: pt.x, y: pt.y,
      radius: r,
      fill: 'rgba(203,75,22,0.3)',
      stroke: '#cb4b16',
      strokeWidth: sw,
      name: 'snap-disc',
    }));
  }
}

// ── Coordinate helpers ────────────────────────────────────────────────────────
function _worldToStage(pt) {
  const scale = _stage.scaleX();
  return {
    x: pt.x * scale + _stage.x(),
    y: pt.y * scale + _stage.y(),
  };
}

function _stageToWorld(pt) {
  const scale = _stage.scaleX();
  return {
    x: (pt.x - _stage.x()) / scale,
    y: (pt.y - _stage.y()) / scale,
  };
}

function _clientToStagePos(clientX, clientY) {
  const rect = _stage.container().getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function _dist2(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function _dist(a, b) { return Math.sqrt(_dist2(a, b)); }

/** Distance from point p to line segment [a,b] */
function _distToSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return _dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return _dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

// ── Hit testing ───────────────────────────────────────────────────────────────
function _tileAtPos(stageX, stageY) {
  const worldPt = _stageToWorld({ x: stageX, y: stageY });
  const scene = getScene();
  // Test in reverse z-order (top first)
  for (let i = scene.zOrder.length - 1; i >= 0; i--) {
    const id = scene.zOrder[i];
    const tile = getTile(id);
    if (!tile) continue;
    if (_pointInTile(worldPt, tile)) return tile;
  }
  return null;
}

function _pointInTile(pt, tile) {
  const wv = worldVerts(tile);
  return _pointInPolygon(pt, wv);
}

function _pointInPolygon(pt, verts) {
  let inside = false;
  const n = verts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = verts[i].x, yi = verts[i].y;
    const xj = verts[j].x, yj = verts[j].y;
    if (((yi > pt.y) !== (yj > pt.y)) && (pt.x < (xj - xi) * (pt.y - yi) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

/** Find the closest edge of a selected tile to a world point (using segment distance) */
function _closestEdge(tile, worldPt) {
  const edges = worldEdges(tile);
  let best = null, bestDist = Infinity;
  for (const e of edges) {
    const d = _distToSegment(worldPt, e.a, e.b);
    if (d < bestDist) { bestDist = d; best = e; }
  }
  return { edge: best, dist: bestDist };
}

// ── Snap: candidate finding ──────────────────────────────────────────────────
function _buildSnapKDTree() {
  if (!_selectedGroupId) return;
  const movingIds = new Set(getTilesByGroup(_selectedGroupId).map(t => t.id));
  const scene = getScene();
  const pts = [];
  for (const tile of scene.tiles) {
    if (movingIds.has(tile.id)) continue;
    const we = worldEdges(tile);
    for (const e of we) {
      pts.push({ x: e.a.x, y: e.a.y, tileId: tile.id, edgeIndex: e.edgeIndex, vertex: 'a' });
      pts.push({ x: e.b.x, y: e.b.y, tileId: tile.id, edgeIndex: e.edgeIndex, vertex: 'b' });
    }
  }
  _snapKDTree = pts.length > 0 ? new KDTree(pts) : null;
  _snapVertexPool = pts;
}

function _findCandidateEdge() {
  if (!_activeEdge || !_snapKDTree) { _candidateEdge = null; return; }

  const activeTile = getTile(_activeEdge.tileId);
  if (!activeTile) { _candidateEdge = null; return; }
  const aeWE = worldEdges(activeTile)[_activeEdge.edgeIndex];

  // Check all edges on non-moving tiles
  const scene = getScene();
  const movingIds = new Set(getTilesByGroup(_selectedGroupId).map(t => t.id));

  let best = null, bestScore = Infinity;

  for (const tile of scene.tiles) {
    if (movingIds.has(tile.id)) continue;
    const edges = worldEdges(tile);
    for (const e of edges) {
      // Optimal pairing
      const d1 = Math.max(_dist(aeWE.a, e.a), _dist(aeWE.b, e.b));
      const d2 = Math.max(_dist(aeWE.a, e.b), _dist(aeWE.b, e.a));
      const score = Math.min(d1, d2);
      if (score < bestScore) {
        bestScore = score;
        best = { tileId: tile.id, edgeIndex: e.edgeIndex };
      }
    }
  }

  _candidateEdge = best;
}

// ── Snap confirmation ─────────────────────────────────────────────────────────
function _confirmSnap() {
  if (!_activeEdge || !_candidateEdge) return;

  const activeTile = getTile(_activeEdge.tileId);
  const candTile = getTile(_candidateEdge.tileId);
  if (!activeTile || !candTile) return;

  const aeWE = worldEdges(activeTile)[_activeEdge.edgeIndex];
  const ceWE = worldEdges(candTile)[_candidateEdge.edgeIndex];

  const movingGroupId = activeTile.groupId;

  // Store pre-snap positions for animation
  const movingTiles = getTilesByGroup(movingGroupId);
  const prePositions = movingTiles.map(t => ({ id: t.id, x: t.transform.x, y: t.transform.y, rotation: t.transform.rotation }));

  // Apply snap
  snapGroupToEdge(movingGroupId, { ...aeWE, tileId: _activeEdge.tileId, edgeIndex: _activeEdge.edgeIndex }, { ...ceWE, tileId: _candidateEdge.tileId, edgeIndex: _candidateEdge.edgeIndex });

  // Animate
  const newGroupId = candTile.groupId; // after merge
  const postTiles = getTilesByGroup(newGroupId).filter(t => prePositions.some(p => p.id === t.id));

  for (const pre of prePositions) {
    const tile = getTile(pre.id);
    if (!tile) continue;
    const node = _tileNodes.get(pre.id);
    if (!node) continue;
    // Temporarily set to pre position
    node.x(pre.x);
    node.y(pre.y);
    node.rotation(pre.rotation);

    // Adjust target rotation to ensure shortest path animation
    let targetRotation = tile.transform.rotation;
    const startRot = pre.rotation % 360;
    const endRot = targetRotation % 360;
    const diff = endRot - startRot;

    // If rotation difference is more than 180°, adjust target to take shorter path
    if (diff > 180) {
      targetRotation -= 360;
    } else if (diff < -180) {
      targetRotation += 360;
    }

    // Animate to final
    node.to({
      x: tile.transform.x,
      y: tile.transform.y,
      rotation: targetRotation,
      duration: ANIM_DURATION,
      easing: Konva.Easings.EaseInOut,
    });
  }

  _selectedGroupId = null;
  _activeEdge = null;
  _candidateEdge = null;
  _snapKDTree = null;

  setTimeout(() => {
    _renderScene();
    _notify();
  }, ANIM_DURATION * 1000 + 50);
  _notify();
}

// ── View transform persistence ────────────────────────────────────────────────
function _restoreViewTransform() {
  const vt = getViewTransform();
  _stage.x(vt.x);
  _stage.y(vt.y);
  _stage.scaleX(vt.scale);
  _stage.scaleY(vt.scale);
  _stage.batchDraw();
}

function _saveViewTransform() {
  setViewTransform({
    x: _stage.x(),
    y: _stage.y(),
    scale: _stage.scaleX(),
  });
}

// ── Pan & zoom ────────────────────────────────────────────────────────────────
const MIN_SCALE = 0.1, MAX_SCALE = 8;

function _applyZoom(delta, centerX, centerY) {
  const oldScale = _stage.scaleX();
  const factor = delta > 0 ? 1.1 : 0.9;
  const newScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, oldScale * factor));
  const pointer = { x: centerX, y: centerY };
  const oldPos = { x: _stage.x(), y: _stage.y() };
  const newPos = {
    x: pointer.x - (pointer.x - oldPos.x) * (newScale / oldScale),
    y: pointer.y - (pointer.y - oldPos.y) * (newScale / oldScale),
  };
  _stage.scale({ x: newScale, y: newScale });
  _stage.position(newPos);
  _stage.batchDraw();
  _saveViewTransform();
}

// ── Touch tracking for pinch/pan ──────────────────────────────────────────────
let _touches = {};
let _lastPinchDist = null;
let _lastPinchCenter = null;

// ── Event binding ─────────────────────────────────────────────────────────────
function _bindEvents() {
  const stageEl = _stage.container();

  // Mouse wheel zoom
  stageEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = stageEl.getBoundingClientRect();
    _applyZoom(-e.deltaY, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  // Pointer events (mouse + touch via Pointer Events API)
  stageEl.addEventListener('pointerdown', _onPointerDown, { passive: false });
  stageEl.addEventListener('pointermove', _onPointerMove, { passive: false });
  stageEl.addEventListener('pointerup', _onPointerUp, { passive: false });
  stageEl.addEventListener('pointercancel', _onPointerUp, { passive: false });
  stageEl.addEventListener('dblclick', (e) => {
    if (_multiselect) handleDoubleTap(e.clientX, e.clientY);
  });
  // Double-tap for touch
  let _lastTapTime = 0, _lastTapX = 0, _lastTapY = 0;
  stageEl.addEventListener('touchend', (e) => {
    if (e.touches.length === 0 && e.changedTouches.length === 1) {
      const now = Date.now();
      const t = e.changedTouches[0];
      const dx = t.clientX - _lastTapX, dy = t.clientY - _lastTapY;
      if (now - _lastTapTime < 300 && Math.sqrt(dx*dx+dy*dy) < 30) {
        if (_multiselect) handleDoubleTap(t.clientX, t.clientY);
      }
      _lastTapTime = now;
      _lastTapX = t.clientX;
      _lastTapY = t.clientY;
    }
  });

  // Touch pinch zoom
  stageEl.addEventListener('touchstart', _onTouchStart, { passive: false });
  stageEl.addEventListener('touchmove', _onTouchMove, { passive: false });
  stageEl.addEventListener('touchend', _onTouchEnd, { passive: false });
}

let _pointers = {};
let _panStart = null;

function _onPointerDown(e) {
  e.preventDefault();
  _pointers[e.pointerId] = { x: e.clientX, y: e.clientY };

  const pointerCount = Object.keys(_pointers).length;
  if (pointerCount > 1) {
    // Multi-touch: enter pinch mode
    _interactMode = 'pinch';
    return;
  }

  const stagePos = _clientToStagePos(e.clientX, e.clientY);
  const worldPt = _stageToWorld(stagePos);

  // Check snap disc hit first
  if (_activeEdge && _candidateEdge) {
    const activeTileHit = getTile(_activeEdge.tileId);
    if (activeTileHit) {
      const aeWE = worldEdges(activeTileHit)[_activeEdge.edgeIndex];
      for (const pt of [aeWE.a, aeWE.b]) {
        const sp = _worldToStage(pt);
        const dx = stagePos.x - sp.x, dy = stagePos.y - sp.y;
        if (Math.sqrt(dx * dx + dy * dy) < SNAP_DISC_RADIUS + 10) {
          _confirmSnap();
          return;
        }
      }
    }
  }

  if (_multiselect) {
    _handleMultiselectPointerDown(worldPt);
    return;
  }

  // In snap mode: if tap on selected tile, try edge activation
  const hitTile = _tileAtPos(stagePos.x, stagePos.y);

  if (_selectedGroupId && hitTile && hitTile.groupId === _selectedGroupId) {
    // Try edge tap: threshold is EDGE_HIT_DIST world units
    const { edge, dist } = _closestEdge(hitTile, worldPt);
    if (dist < EDGE_HIT_DIST) {
      _activeEdge = { tileId: hitTile.id, edgeIndex: edge.edgeIndex };
      _buildSnapKDTree();
      _findCandidateEdge();
      _renderScene();
      _notify();
      _interactMode = 'edge-tap';
      return;
    }
    // Drag the group
    _interactMode = 'dragging-tile';
    _dragStart = { clientX: e.clientX, clientY: e.clientY, worldPt };
    pushHistoryAndBring(_selectedGroupId);
    _didMove = false;
    return;
  }

  if (_selectedGroupId && hitTile && hitTile.groupId !== _selectedGroupId) {
    // Switch selection
    _selectGroup(hitTile.groupId);
    _interactMode = 'dragging-tile';
    _dragStart = { clientX: e.clientX, clientY: e.clientY, worldPt };
    pushHistoryAndBring(hitTile.groupId);
    _didMove = false;
    return;
  }

  if (!_selectedGroupId && hitTile) {
    _selectGroup(hitTile.groupId);
    _interactMode = 'dragging-tile';
    _dragStart = { clientX: e.clientX, clientY: e.clientY, worldPt };
    pushHistoryAndBring(hitTile.groupId);
    _didMove = false;
    return;
  }

  if (_selectedGroupId && !hitTile) {
    // Outside selected group but not on a tile — check if we should rotate
    const bbox = groupBBoxCenter(_selectedGroupId);
    const bboxStage = _worldToStage(bbox);
    // It's a drag outside the group — rotate
    _interactMode = 'rotating';
    _rotatePivot = bbox;
    _rotateRef = Math.atan2(stagePos.y - bboxStage.y, stagePos.x - bboxStage.x);
    pushHistoryAndBring(_selectedGroupId);
    _didMove = false;
    return;
  }

  // Pan canvas
  _interactMode = 'dragging-canvas';
  _panStart = { clientX: e.clientX, clientY: e.clientY, stageX: _stage.x(), stageY: _stage.y() };
}

function _onPointerMove(e) {
  _pointers[e.pointerId] = { x: e.clientX, y: e.clientY };

  const pointerCount = Object.keys(_pointers).length;
  if (pointerCount > 1) return; // handled by touch events

  if (_interactMode === 'dragging-tile' && _dragStart && _selectedGroupId) {
    const scale = _stage.scaleX();
    const dx = (e.clientX - _dragStart.clientX) / scale;
    const dy = (e.clientY - _dragStart.clientY) / scale;
    const ids = getTilesByGroup(_selectedGroupId).map(t => t.id);
    translateTiles(ids, dx - (_lastMoveDelta?.dx || 0), dy - (_lastMoveDelta?.dy || 0));
    _lastMoveDelta = { dx, dy };
    _didMove = true;

    if (_activeEdge) {
      _findCandidateEdge();
    }
    _renderScene();
  } else if (_interactMode === 'rotating' && _rotatePivot && _selectedGroupId) {
    const stagePos = _clientToStagePos(e.clientX, e.clientY);
    const bboxStage = _worldToStage(_rotatePivot);
    const angle = Math.atan2(stagePos.y - bboxStage.y, stagePos.x - bboxStage.x);
    const dAngle = (angle - _rotateRef) * 180 / Math.PI;
    _rotateRef = angle;
    const ids = getTilesByGroup(_selectedGroupId).map(t => t.id);
    rotateTilesAround(ids, _rotatePivot.x, _rotatePivot.y, dAngle);
    _didMove = true;

    if (_activeEdge) {
      _findCandidateEdge();
    }
    _renderScene();
  } else if (_interactMode === 'dragging-canvas' && _panStart) {
    _stage.x(_panStart.stageX + (e.clientX - _panStart.clientX));
    _stage.y(_panStart.stageY + (e.clientY - _panStart.clientY));
    _stage.batchDraw();
  }
}

let _lastMoveDelta = null;

function _onPointerUp(e) {
  delete _pointers[e.pointerId];

  if (_interactMode === 'edge-tap') {
    // Already handled in pointerdown
  } else if (_interactMode === 'rotating' && !_didMove) {
    // Tap on empty space → deselect
    _deselectAll();
  } else if (_interactMode === 'dragging-tile' && !_didMove) {
    // It was a click/tap — deselect if not on a tile
    const stagePos = _clientToStagePos(e.clientX, e.clientY);
    const hitTile = _tileAtPos(stagePos.x, stagePos.y);
    if (!hitTile) _deselectAll();
  }

  _interactMode = 'idle';
  _dragStart = null;
  if (_panStart) _saveViewTransform();
  _panStart = null;
  _rotatePivot = null;
  _rotateRef = null;
  _lastMoveDelta = null;
  _didMove = false;
}

// ── Touch pinch ───────────────────────────────────────────────────────────────
function _onTouchStart(e) {
  if (e.touches.length === 2) {
    e.preventDefault();
    _lastPinchDist = _getTouchDist(e.touches);
    _lastPinchCenter = _getTouchCenter(e.touches);
  }
}

function _onTouchMove(e) {
  if (e.touches.length === 2) {
    e.preventDefault();
    const dist = _getTouchDist(e.touches);
    const center = _getTouchCenter(e.touches);
    const rect = _stage.container().getBoundingClientRect();

    // Pan
    if (_lastPinchCenter) {
      const dx = center.x - _lastPinchCenter.x;
      const dy = center.y - _lastPinchCenter.y;
      _stage.x(_stage.x() + dx);
      _stage.y(_stage.y() + dy);
    }

    // Zoom
    if (_lastPinchDist) {
      const scale = _stage.scaleX() * (dist / _lastPinchDist);
      const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
      const cx = center.x - rect.left, cy = center.y - rect.top;
      const oldPos = { x: _stage.x(), y: _stage.y() };
      const factor = clamped / _stage.scaleX();
      _stage.scale({ x: clamped, y: clamped });
      _stage.x(cx - (cx - oldPos.x) * factor);
      _stage.y(cy - (cy - oldPos.y) * factor);
    }

    _lastPinchDist = dist;
    _lastPinchCenter = center;
    _stage.batchDraw();
  }
}

function _onTouchEnd(e) {
  if (e.touches.length < 2) {
    _saveViewTransform();
    _lastPinchDist = null;
    _lastPinchCenter = null;
  }
}

function _getTouchDist(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

function _getTouchCenter(touches) {
  return {
    x: (touches[0].clientX + touches[1].clientX) / 2,
    y: (touches[0].clientY + touches[1].clientY) / 2,
  };
}

// ── Multiselect ───────────────────────────────────────────────────────────────
function _handleMultiselectPointerDown(worldPt) {
  const scene = getScene();
  for (let i = scene.zOrder.length - 1; i >= 0; i--) {
    const tile = getTile(scene.zOrder[i]);
    if (!tile) continue;
    if (_pointInTile(worldPt, tile)) {
      if (_multiIds.has(tile.id)) {
        _multiIds.delete(tile.id);
      } else {
        _multiIds.add(tile.id);
      }
      _renderScene();
      _notify();
      return;
    }
  }
}

export function handleDoubleTap(clientX, clientY) {
  if (!_multiselect) return;
  const stagePos = _clientToStagePos(clientX, clientY);
  const worldPt = _stageToWorld(stagePos);
  const hitTile = _tileAtPos(stagePos.x, stagePos.y);
  if (hitTile) {
    const groupTiles = getTilesByGroup(hitTile.groupId);
    for (const t of groupTiles) _multiIds.add(t.id);
    _renderScene();
    _notify();
  }
}

// ── Public API ────────────────────────────────────────────────────────────────
function _selectGroup(groupId) {
  _selectedGroupId = groupId;
  _activeEdge = null;
  _candidateEdge = null;
  _snapKDTree = null;
  bringGroupToTop(groupId);
  _renderScene();
  _notify();
}

export function deselectAll() {
  _deselectAll();
}

function _deselectAll() {
  _selectedGroupId = null;
  _activeEdge = null;
  _candidateEdge = null;
  _snapKDTree = null;
  _multiIds.clear();
  _renderScene();
  _notify();
}

export function deleteSelected() {
  if (!_selectedGroupId) return;
  // Only delete the "most recently touched" tile — top of z-order in group
  const group = getTilesByGroup(_selectedGroupId);
  if (group.length === 0) return;
  const scene = getScene();
  let topTile = null;
  for (let i = scene.zOrder.length - 1; i >= 0; i--) {
    const t = getTile(scene.zOrder[i]);
    if (t && t.groupId === _selectedGroupId) { topTile = t; break; }
  }
  if (!topTile) return;
  removeTile(topTile.id);
  _tileNodes.get(topTile.id)?.destroy();
  _tileNodes.delete(topTile.id);

  const remaining = getTilesByGroup(_selectedGroupId);
  if (remaining.length === 0) _selectedGroupId = null;
  _renderScene();
  _notify();
}

export function deleteSelectedGroup() {
  if (!_selectedGroupId) return;
  // Delete all tiles in the selected group
  const group = getTilesByGroup(_selectedGroupId);
  const ids = group.map(t => t.id);

  for (const id of ids) {
    _tileNodes.get(id)?.destroy();
    _tileNodes.delete(id);
  }

  removeTiles(ids);
  _selectedGroupId = null;
  _renderScene();
  _notify();
}

export function toggleMultiselect() {
  _multiselect = !_multiselect;
  _multiIds.clear();
  _selectedGroupId = null;
  _activeEdge = null;
  _candidateEdge = null;
  _renderScene();
  _notify();
  return _multiselect;
}

export function isMultiselect() { return _multiselect; }
export function getMultiIds() { return [..._multiIds]; }
export function getSelectedGroupId() { return _selectedGroupId; }
export function hasActiveEdge() { return !!_activeEdge; }

export function groupSelected() {
  if (_multiIds.size === 0) return;
  assignNewGroup([..._multiIds]);
  _renderScene();
  _notify();
}

export function deleteMultiSelected() {
  if (_multiIds.size === 0) return;
  const ids = [..._multiIds];
  removeTiles(ids);
  for (const id of ids) {
    _tileNodes.get(id)?.destroy();
    _tileNodes.delete(id);
  }
  _multiIds.clear();
  _multiselect = false;
  _renderScene();
  _notify();
}

export function cloneSelected() {
  if (_multiIds.size === 0) return;
  cloneTiles([..._multiIds], EDGE_LENGTH, EDGE_LENGTH);
  _renderScene();
  _notify();
}

export function toggleGirih() {
  _showGirih = !_showGirih;
  _applyVisibility();
  _tileLayer.batchDraw();
  _notify();
}

export function toggleTiles() {
  _showTiles = !_showTiles;
  _applyVisibility();
  _tileLayer.batchDraw();
  _notify();
}

export function exportScene() {
  const data = exportSceneData();
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'girih.json';
  a.click();
  URL.revokeObjectURL(url);
}

export function doUndo() {
  undo();
  _selectedGroupId = null;
  _activeEdge = null;
  _candidateEdge = null;
  _renderScene();
  _notify();
}

export function doRedo() {
  redo();
  _selectedGroupId = null;
  _activeEdge = null;
  _candidateEdge = null;
  _renderScene();
  _notify();
}

function _notify() {
  if (_onStateChange) _onStateChange({
    selectedGroupId: _selectedGroupId,
    activeEdge: _activeEdge,
    multiselect: _multiselect,
    multiIds: [..._multiIds],
    canUndo: canUndo(),
    canRedo: canRedo(),
    showGirih: _showGirih,
    showTiles: _showTiles,
  });
}

// ── Project management ────────────────────────────────────────────────────────
export function doCreateProject(name) {
  const projectId = createProject(name);
  switchProject(projectId);
  _renderScene();
  _notify();
  return projectId;
}

export function doSwitchProject(projectId) {
  switchProject(projectId);
  _renderScene();
  _notify();
}

export function doRenameProject(projectId, newName) {
  renameProject(projectId, newName);
  _notify();
}

export function doDeleteProject(projectId) {
  deleteProject(projectId);
  _renderScene();
  _notify();
}

export function doImportProject(data, name) {
  importSceneData(data, name);
  _renderScene();
  _notify();
}

export function getProjectsList() {
  return getProjects();
}

export function getCurrentProjectName() {
  return getActiveProjectName();
}

export function getExportData() {
  return exportSceneData();
}

// ── Tile placement from sidebar drop ─────────────────────────────────────────
export function placeTileAtClient(type, clientX, clientY) {
  _placeTileAtClient(type, clientX, clientY);
}

function _placeTileAtClient(type, clientX, clientY) {
  const stagePos = _clientToStagePos(clientX, clientY);
  const worldPt = _stageToWorld(stagePos);
  const tile = makeTile(type, worldPt.x, worldPt.y);
  addTile(tile);
  _tileNodes.delete(tile.id); // will be re-created in renderScene
  _renderScene();
  _notify();
}
