/**
 * sidebar.js — Tile picker sidebar with drag-to-canvas
 */

import { TILE_DEFS, TILE_COLORS, TILE_TYPES, COLOR_INTENSITY, blendColor } from './tiles.js';
import { placeTileAtClient } from './canvas.js';

export function initSidebar() {
  const sidebar = document.getElementById('sidebar');
  sidebar.innerHTML = '';

  for (const type of TILE_TYPES) {
    const def = TILE_DEFS[type];
    const color = blendColor(TILE_COLORS[type], COLOR_INTENSITY);

    const thumb = document.createElement('div');
    thumb.className = 'tile-thumb';
    thumb.title = def.label;

    // Draw a mini canvas preview
    const cvs = document.createElement('canvas');
    cvs.width = 56;
    cvs.height = 56;
    _drawThumb(cvs, def, color);
    thumb.appendChild(cvs);

    // Drag to canvas
    let isDragging = false;
    let ghostEl = document.getElementById('drag-ghost');

    const startDrag = (clientX, clientY) => {
      isDragging = true;
      _drawThumb(ghostEl, def, color, 80);
      ghostEl.style.display = 'block';
      ghostEl.style.left = clientX + 'px';
      ghostEl.style.top = clientY + 'px';
    };

    const moveDrag = (clientX, clientY) => {
      if (!isDragging) return;
      ghostEl.style.left = clientX + 'px';
      ghostEl.style.top = clientY + 'px';
    };

    const endDrag = (clientX, clientY) => {
      if (!isDragging) return;
      isDragging = false;
      ghostEl.style.display = 'none';

      // Check if dropped on canvas
      const canvasContainer = document.getElementById('canvas-container');
      const rect = canvasContainer.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
        placeTileAtClient(type, clientX, clientY);
      }
    };

    // Mouse
    thumb.addEventListener('mousedown', (e) => {
      e.preventDefault();
      startDrag(e.clientX, e.clientY);
      const mm = (e2) => moveDrag(e2.clientX, e2.clientY);
      const mu = (e2) => { endDrag(e2.clientX, e2.clientY); window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
      window.addEventListener('mousemove', mm);
      window.addEventListener('mouseup', mu);
    });

    // Touch
    thumb.addEventListener('touchstart', (e) => {
      e.preventDefault();
      const t = e.touches[0];
      startDrag(t.clientX, t.clientY);
    }, { passive: false });

    thumb.addEventListener('touchmove', (e) => {
      e.preventDefault();
      const t = e.touches[0];
      moveDrag(t.clientX, t.clientY);
    }, { passive: false });

    thumb.addEventListener('touchend', (e) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      endDrag(t.clientX, t.clientY);
    }, { passive: false });

    sidebar.appendChild(thumb);
  }
}

function _drawThumb(cvs, def, color, size = 56) {
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const verts = def.verts;
  const xs = verts.map(v => v.x), ys = verts.map(v => v.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const fw = maxX - minX, fh = maxY - minY;
  const padding = size * 0.1;
  const scale = Math.min((size - padding * 2) / fw, (size - padding * 2) / fh);
  const cx = size / 2 - (minX + fw / 2) * scale;
  const cy = size / 2 - (minY + fh / 2) * scale;

  ctx.beginPath();
  verts.forEach((v, i) => {
    const px = v.x * scale + cx, py = v.y * scale + cy;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(15,15,30,0.6)';
  ctx.lineWidth = 1;
  ctx.stroke();
}
