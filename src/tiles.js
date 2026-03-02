/**
 * tiles.js — Girih tile geometry definitions
 *
 * All tiles share edge length EDGE_LENGTH.
 * Vertices are defined in local space with the geometric center at (0,0).
 * Angles in degrees, vertices listed counter-clockwise.
 */

export const EDGE_LENGTH = 80; // px, canonical edge length

const DEG = Math.PI / 180;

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

export const TILE_DEFS = {
  'decagon':           { verts: decagonVerts,    label: 'Decagon',   sides: 10 },
  'pentagon':          { verts: pentagonVerts,   label: 'Pentagon',  sides: 5  },
  'elongated-hexagon': { verts: elongatedHexVerts, label: 'Hex',    sides: 6  },
  'rhombus':           { verts: rhombusVerts,    label: 'Rhombus',   sides: 4  },
  'bow-tie':           { verts: bowtieVerts,     label: 'Bow-tie',   sides: 6  },
};

export const TILE_TYPES = Object.keys(TILE_DEFS);

/**
 * Given a list of vertices in local space, return an array of edges.
 * Each edge: { a: {x,y}, b: {x,y}, midpoint: {x,y}, index: i }
 */
export function getEdges(verts) {
  const n = verts.length;
  return verts.map((v, i) => {
    const next = verts[(i + 1) % n];
    return {
      a: v,
      b: next,
      midpoint: { x: (v.x + next.x) / 2, y: (v.y + next.y) / 2 },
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
