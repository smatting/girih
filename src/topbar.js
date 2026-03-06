/**
 * topbar.js — Top bar buttons, state-driven
 */

import {
  deselectAll, deleteSelected, toggleMultiselect,
  groupSelected, deleteMultiSelected, cloneSelected,
  doUndo, doRedo, toggleGirih, toggleTiles, exportScene,
} from './canvas.js';
import { canUndo, canRedo } from './state.js';

let _state = {
  selectedGroupId: null,
  activeEdge: null,
  multiselect: false,
  multiIds: [],
  canUndo: false,
  canRedo: false,
  showGirih: true,
  showTiles: true,
};

export function initTopbar() {
  renderTopbar(_state);
}

export function updateTopbar(newState) {
  _state = { ..._state, ...newState };
  renderTopbar(_state);
}

function renderTopbar(s) {
  const bar = document.getElementById('topbar');
  bar.innerHTML = '';

  const add = (label, cls, action, disabled = false) => {
    const btn = document.createElement('button');
    btn.className = 'tb-btn' + (cls ? ' ' + cls : '');
    btn.textContent = label;
    btn.disabled = disabled;
    btn.addEventListener('click', action);
    bar.appendChild(btn);
    return btn;
  };

  const spacer = () => {
    const s = document.createElement('div');
    s.className = 'spacer';
    bar.appendChild(s);
  };

  // Title
  const title = document.createElement('div');
  title.style.cssText = 'color:rgba(255,255,255,0.4);font-size:14px;font-weight:600;letter-spacing:2px;text-transform:uppercase;padding:0 8px;';
  title.textContent = 'Girih';
  bar.appendChild(title);

  spacer();

  if (s.multiselect) {
    // Multiselect mode
    add('Done', '', () => { toggleMultiselect(); });
    if (s.multiIds.length > 0) {
      add('Group', '', () => { groupSelected(); });
      add('Clone', '', () => { cloneSelected(); });
      add('Delete', 'danger', () => { deleteMultiSelected(); });
    }
    spacer();
    add('⟲', '', doUndo, !s.canUndo);
    add('⟳', '', doRedo, !s.canRedo);
  } else if (s.activeEdge) {
    // Snap mode
    add('Deselect', '', deselectAll);
    spacer();
    add('⟲', '', doUndo, !s.canUndo);
    add('⟳', '', doRedo, !s.canRedo);
  } else if (s.selectedGroupId) {
    // Normal selection
    add('Deselect', '', deselectAll);
    add('Delete', 'danger', deleteSelected);
    add('⊞ Multiselect', '', () => { toggleMultiselect(); });
    spacer();
    add('⟲', '', doUndo, !s.canUndo);
    add('⟳', '', doRedo, !s.canRedo);
  } else {
    // Nothing selected
    add('⊞ Multiselect', '', () => { toggleMultiselect(); });
    spacer();
    add('⟲', '', doUndo, !s.canUndo);
    add('⟳', '', doRedo, !s.canRedo);
  }

  spacer();
  add('Tiles', s.showTiles ? 'active' : 'inactive', () => { toggleTiles(); });
  add('Girih', s.showGirih ? 'active' : 'inactive', () => { toggleGirih(); });
  add('Export', '', () => { exportScene(); });
}
