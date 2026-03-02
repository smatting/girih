/**
 * kdtree.js — Simple 2D KD tree for nearest-neighbour queries
 */

export class KDTree {
  constructor(points) {
    // points: array of { x, y, ...metadata }
    this.root = this._build(points.slice(), 0);
  }

  _build(pts, depth) {
    if (pts.length === 0) return null;
    const axis = depth % 2 === 0 ? 'x' : 'y';
    pts.sort((a, b) => a[axis] - b[axis]);
    const mid = Math.floor(pts.length / 2);
    return {
      point: pts[mid],
      left: this._build(pts.slice(0, mid), depth + 1),
      right: this._build(pts.slice(mid + 1), depth + 1),
    };
  }

  /**
   * Find the nearest point to query {x, y}.
   * Returns { point, dist2 }
   */
  nearest(query) {
    let best = { point: null, dist2: Infinity };
    this._search(this.root, query, 0, best);
    return best;
  }

  _search(node, query, depth, best) {
    if (!node) return;
    const dx = query.x - node.point.x;
    const dy = query.y - node.point.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < best.dist2) {
      best.dist2 = d2;
      best.point = node.point;
    }
    const axis = depth % 2 === 0 ? 'x' : 'y';
    const diff = query[axis] - node.point[axis];
    const [first, second] = diff <= 0 ? [node.left, node.right] : [node.right, node.left];
    this._search(first, query, depth + 1, best);
    if (diff * diff < best.dist2) {
      this._search(second, query, depth + 1, best);
    }
  }

  /**
   * Find the k nearest points to query.
   */
  kNearest(query, k) {
    const best = []; // max-heap by dist2
    this._searchK(this.root, query, 0, best, k);
    return best.sort((a, b) => a.dist2 - b.dist2);
  }

  _searchK(node, query, depth, best, k) {
    if (!node) return;
    const dx = query.x - node.point.x;
    const dy = query.y - node.point.y;
    const d2 = dx * dx + dy * dy;

    if (best.length < k || d2 < best[best.length - 1]?.dist2) {
      best.push({ point: node.point, dist2: d2 });
      best.sort((a, b) => a.dist2 - b.dist2);
      if (best.length > k) best.pop();
    }

    const axis = depth % 2 === 0 ? 'x' : 'y';
    const diff = query[axis] - node.point[axis];
    const [first, second] = diff <= 0 ? [node.left, node.right] : [node.right, node.left];
    this._searchK(first, query, depth + 1, best, k);
    const worstDist2 = best.length === k ? best[best.length - 1].dist2 : Infinity;
    if (diff * diff < worstDist2) {
      this._searchK(second, query, depth + 1, best, k);
    }
  }
}
