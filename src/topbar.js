/**
 * topbar.js — Minimal state-driven topbar updates
 */

import {
  doUndo, doRedo, toggleGirih, toggleTiles, toggleMultiselect,
  groupSelected, deleteMultiSelected, cloneSelected, deleteSelectedGroup,
  doCreateProject, doSwitchProject, doRenameProject, doDeleteProject,
  doImportProject, getProjectsList, getCurrentProjectName, getExportData,
} from './canvas.js';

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

// Action handler map
const ACTION_HANDLERS = {
  toggleMultiselect: toggleMultiselect,
  toggleTiles: toggleTiles,
  toggleGirih: toggleGirih,
  undo: doUndo,
  redo: doRedo,
  group: groupSelected,
  clone: cloneSelected,
  delete: deleteSelectedGroup,
  deleteMulti: deleteMultiSelected,
  menu: () => window.openModal?.('modal-menu'),
  projects: () => window.openProjectsModal?.(),
};

export function initTopbar() {
  // Set up event delegation on nav
  const nav = document.querySelector('nav');
  if (!nav) return;

  nav.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (btn) {
      const action = btn.dataset.action;
      const handler = ACTION_HANDLERS[action];
      if (handler && typeof handler === 'function') {
        handler();
      }
    }
  });

  updateTopbarState(_state);
}

export function updateTopbar(newState) {
  _state = { ..._state, ...newState };
  updateTopbarState(_state);
}

// Expose modal functions to global scope
window.doCreateProjectAction = (name) => doCreateProject(name);
window.doSwitchProjectAction = (projectId) => doSwitchProject(projectId);
window.doRenameProjectAction = (projectId, newName) => doRenameProject(projectId, newName);
window.doDeleteProjectAction = (projectId) => doDeleteProject(projectId);
window.doImportProjectAction = (data, name) => doImportProject(data, name);
window.getProjectsListAction = () => getProjectsList();
window.getExportDataAction = () => getExportData();
window.toggleTilesAction = () => toggleTiles();
window.toggleGirhAction = () => toggleGirih();

function updateTopbarState(s) {
  const appDiv = document.getElementById('app');
  const navNormal = document.getElementById('nav-normal');
  const navMultiselect = document.getElementById('nav-multiselect');

  // Toggle button groups and background tint based on multiselect mode
  if (s.multiselect) {
    if (navNormal) navNormal.style.display = 'none';
    if (navMultiselect) navMultiselect.style.display = 'flex';
    if (appDiv) appDiv.classList.add('multiselect-mode');
  } else {
    if (navNormal) navNormal.style.display = 'flex';
    if (navMultiselect) navMultiselect.style.display = 'none';
    if (appDiv) appDiv.classList.remove('multiselect-mode');
  }

  // Update Undo buttons
  const undoBtn = document.getElementById('btn-undo');
  const undoBtnM = document.getElementById('btn-undo-m');
  if (undoBtn) undoBtn.disabled = !s.canUndo;
  if (undoBtnM) undoBtnM.disabled = !s.canUndo;

  // Update Redo buttons
  const redoBtn = document.getElementById('btn-redo');
  const redoBtnM = document.getElementById('btn-redo-m');
  if (redoBtn) redoBtn.disabled = !s.canRedo;
  if (redoBtnM) redoBtnM.disabled = !s.canRedo;

  // Update Tiles button (active state)
  const tilesBtn = document.getElementById('btn-tiles');
  const menuTilesBtn = document.getElementById('menu-tiles');
  if (tilesBtn) tilesBtn.dataset.active = s.showTiles ? 'true' : 'false';
  if (menuTilesBtn) menuTilesBtn.dataset.active = s.showTiles ? 'true' : 'false';

  // Update Girih button (active state)
  const girhBtn = document.getElementById('btn-girih');
  const menuGirhBtn = document.getElementById('menu-girih');
  if (girhBtn) girhBtn.dataset.active = s.showGirih ? 'true' : 'false';
  if (menuGirhBtn) menuGirhBtn.dataset.active = s.showGirih ? 'true' : 'false';

  // In normal mode, show/hide delete button based on selection
  if (!s.multiselect) {
    const deleteBtn = document.getElementById('btn-delete');
    const hasSelection = !!s.selectedGroupId;
    if (deleteBtn) deleteBtn.style.display = hasSelection ? 'flex' : 'none';
  }

  // In multiselect mode, enable/disable action buttons based on selection
  if (s.multiselect) {
    const hasSelection = s.multiIds.length > 0;
    const groupBtn = document.getElementById('btn-group');
    const cloneBtn = document.getElementById('btn-clone');
    const deleteBtn = document.getElementById('btn-delete-multi');
    if (groupBtn) groupBtn.disabled = !hasSelection;
    if (cloneBtn) cloneBtn.disabled = !hasSelection;
    if (deleteBtn) deleteBtn.disabled = !hasSelection;
  }
}
