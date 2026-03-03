/**
 * tiles.js — Girih tile geometry definitions
 *
 * All tiles share edge length EDGE_LENGTH.
 * Vertices are defined in local space with the geometric center at (0,0).
 * Polygon construction walks clockwise in screen space (Y-down), so edges
 * are ordered clockwise and the interior lies to the RIGHT of each edge direction.
 */

export const EDGE_LENGTH = 80; // px, canonical edge length

const DEG = Math.PI / 180;

/**
 * Angle (radians) between an edge and its girih line, measured at the edge midpoint.
 * ~54° matches traditional girih proportions; tune as needed.
 */
export let GIRIH_THETA = 54 * DEG;

/**
 * Build a polygon from a starting vertex, a list of interior angles (degrees),
 * and a constant edge length. The polygon is then centered at (0,0).
 */
function buildPolygon(interiorAngles, edgeLength = EDGE_LENGTH) {
  const n = interiorAngles.length;
  // We walk around the polygon: at each vertex we turn by the exterior angle.
  // exterior angle = 180 - interior angle (for convex; for reflex use 360 - interior)
  const verts = [];
  let x = 0, y = 0;
  let dir = 0; // current direction in degrees (pointing right)
  verts.push({ x, y });

  for (let i = 0; i < n - 1; i++) {
    // Move forward by edgeLength in direction `dir`
    x += edgeLength * Math.cos(dir * DEG);
    y += edgeLength * Math.sin(dir * DEG);
    verts.push({ x, y });
    // Turn: exterior angle = 180 - interior (for standard convex)
    // For reflex interior angles (>180), exterior = 180 - interior (negative = right turn)
    const exterior = 180 - interiorAngles[i];
    dir += exterior; // left turn = positive
  }

  // Center at centroid
  const cx = verts.reduce((s, v) => s + v.x, 0) / n;
  const cy = verts.reduce((s, v) => s + v.y, 0) / n;
  return verts.map(v => ({ x: v.x - cx, y: v.y - cy }));
}

/**
 * Build a regular polygon (all angles equal).
 */
function regularPolygon(n, edgeLength = EDGE_LENGTH) {
  const angles = Array(n).fill((n - 2) * 180 / n);
  return buildPolygon(angles, edgeLength);
}

// ── Tile definitions ──────────────────────────────────────────────────────────

// Decagon: 10 sides, all interior angles 144°
const decagonVerts = regularPolygon(10);

// Pentagon: 5 sides, all interior angles 108°
const pentagonVerts = regularPolygon(5);

// Elongated Hexagon: 6 sides, angles 72°, 144°, 144°, 72°, 144°, 144°
const elongatedHexVerts = buildPolygon([72, 144, 144, 72, 144, 144]);

// Rhombus: 4 sides, angles 72°, 108°, 72°, 108°
const rhombusVerts = buildPolygon([72, 108, 72, 108]);

// Bow-tie: 6 sides, angles 72°, 72°, 216°, 72°, 72°, 216°
const bowtieVerts = buildPolygon([72, 72, 216, 72, 72, 216]);

// Solarized palette assignments
// base: yellow #b58900, orange #cb4b16, red #dc322f, magenta #d33682,
//       violet #6c71c4, blue #268bd2, cyan #2aa198, green #859900
export const TILE_COLORS = {
  'decagon':           '#268bd2', // blue
  'pentagon':          '#2aa198', // cyan
  'elongated-hexagon': '#b58900', // yellow
  'rhombus':           '#6c71c4', // violet
  'bow-tie':           '#d33682', // magenta
};

/**
 * Girih line pairs for each tile type.
 *
 * Each pair [i, j] defines one girih line:
 *   - starts at the midpoint of edge i, going RIGHT (clockwise from edge direction)
 *   - ends   at the midpoint of edge j, arriving from the LEFT (counter-clockwise)
 *   - both half-lines meet at an interior intersection point
 *
 * Edges are numbered in construction order (0-based, clockwise in screen space).
 * Fill in the pairs yourself; leave empty to draw no girih lines on that tile.
 */
export const TILE_DEFS = {
  'decagon':           { verts: decagonVerts,      label: 'Decagon',  sides: 10, girihPairs: [[0, 2], [2, 4], [4, 6], [6, 8], [8, 0], [1, 3], [3, 5], [5, 7], [7, 9], [9, 1]] },
  'pentagon':          { verts: pentagonVerts,     label: 'Pentagon', sides: 5,  girihPairs: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]] },
  'elongated-hexagon': { verts: elongatedHexVerts, label: 'Hex',      sides: 6,  girihPairs: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0]] },
  'rhombus':           { verts: rhombusVerts,      label: 'Rhombus',  sides: 4,  girihPairs: [[0, 1], [1, 2], [2, 3], [3, 0]] },
  'bow-tie':           { verts: bowtieVerts,       label: 'Bow-tie',  sides: 6,  girihPairs: [[0, 1], [1, 2], [3, 4], [4, 5], [5, 3], [2, 0]] },
};

export const TILE_TYPES = Object.keys(TILE_DEFS);

// ── Edge helpers ──────────────────────────────────────────────────────────────

/**
 * Given a list of vertices in local space, return an array of edges.
 * Each edge: { a, b, midpoint, dir, index }
 *   dir — unit vector from a to b, consistent with construction order
 */
export function getEdges(verts) {
  const n = verts.length;
  return verts.map((v, i) => {
    const next = verts[(i + 1) % n];
    const dx = next.x - v.x, dy = next.y - v.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    return {
      a: v,
      b: next,
      midpoint: { x: (v.x + next.x) / 2, y: (v.y + next.y) / 2 },
      dir: { x: dx / len, y: dy / len },
      index: i,
    };
  });
}

/**
 * Apply a 2D transform { x, y, rotation (degrees) } to a point.
 */
export function applyTransform(pt, tf) {
  const r = tf.rotation * DEG;
  const cos = Math.cos(r), sin = Math.sin(r);
  return {
    x: cos * pt.x - sin * pt.y + tf.x,
    y: sin * pt.x + cos * pt.y + tf.y,
  };
}

/**
 * Get world-space vertices for a tile.
 */
export function worldVerts(tile) {
  const def = TILE_DEFS[tile.type];
  return def.verts.map(v => applyTransform(v, tile.transform));
}

/**
 * Get world-space edges for a tile.
 */
export function worldEdges(tile) {
  const wv = worldVerts(tile);
  return getEdges(wv).map((e, i) => ({ ...e, tileId: tile.id, edgeIndex: i }));
}

// ── Girih line construction ───────────────────────────────────────────────────

/**
 * Rotate vector v clockwise in screen space (= visually right turn) by theta radians.
 * The polygon interior lies to the right of each edge, so rotateRight points inward.
 */
function rotateRight(v, theta) {
  const c = Math.cos(theta), s = Math.sin(theta);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/**
 * Rotate vector v counter-clockwise in screen space (= visually left turn) by theta.
 */
function rotateLeft(v, theta) {
  const c = Math.cos(theta), s = Math.sin(theta);
  return { x: v.x * c + v.y * s, y: -v.x * s + v.y * c };
}

/**
 * Compute girih line paths in LOCAL (tile) coordinate space for a given tile type.
 *
 * Returns an array of triplets, one per pair in girihPairs:
 *   [ [startMid, intersection, endMid], ... ]
 *
 * startMid and endMid are the midpoints of the two edges.
 * intersection is the interior point where the two half-lines meet.
 *
 * If a pair produces parallel lines (degenerate), it is silently skipped.
 */
export function localGirihLines(type) {
  const def = TILE_DEFS[type];
  const edges = getEdges(def.verts);
  const lines = [];

  for (const [si, ei] of def.girihPairs) {
    const se = edges[si]; // start edge
    const ee = edges[ei]; // end edge

    // Half-line directions from each midpoint
    const r1 = rotateRight(se.dir, GIRIH_THETA); // from start midpoint, going right
    const r2 = rotateLeft(ee.dir, GIRIH_THETA);  // from end midpoint, going left

    // Solve: se.midpoint + t*r1 = ee.midpoint + s*r2
    const dx = ee.midpoint.x - se.midpoint.x;
    const dy = ee.midpoint.y - se.midpoint.y;
    const det = r2.x * r1.y - r1.x * r2.y;
    if (Math.abs(det) < 1e-9) {
      // Rays are coincident — midpoints are collinear along the ray.
      // Degenerate girih line is a straight segment; use segment midpoint as P.
      const P = { x: (se.midpoint.x + ee.midpoint.x) / 2, y: (se.midpoint.y + ee.midpoint.y) / 2 };
      lines.push([se.midpoint, P, ee.midpoint]);
      continue;
    }

    const t = (r2.x * dy - r2.y * dx) / det;
    const P = {
      x: se.midpoint.x + t * r1.x,
      y: se.midpoint.y + t * r1.y,
    };

    lines.push([se.midpoint, P, ee.midpoint]);
  }

  return lines;
}

/**
 * Compute girih line paths in WORLD space for a tile instance.
 * Same structure as localGirihLines but with the tile's transform applied.
 */
export function worldGirihLines(tile) {
  return localGirihLines(tile.type).map(([a, p, b]) => [
    applyTransform(a, tile.transform),
    applyTransform(p, tile.transform),
    applyTransform(b, tile.transform),
  ]);
}

// ── Misc ──────────────────────────────────────────────────────────────────────

/**
 * Axis-aligned bounding box for a set of world-space points.
 */
export function aabb(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/**
 * Intensity-blended color (0=white, 1=full color)
 */
export function blendColor(hex, intensity) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const ri = Math.round(255 + (r - 255) * intensity);
  const gi = Math.round(255 + (g - 255) * intensity);
  const bi = Math.round(255 + (b - 255) * intensity);
  return `rgb(${ri},${gi},${bi})`;
}

export const COLOR_INTENSITY = 0.85;
