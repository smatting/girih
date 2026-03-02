/**
 * main.js — Entry point
 */

import { loadScene } from './state.js';
import { initCanvas, renderScene } from './canvas.js';
import { initSidebar } from './sidebar.js';
import { initTopbar, updateTopbar } from './topbar.js';

// Load persisted scene
loadScene();

// Init UI
initTopbar();
initSidebar();
initCanvas('konva-container', (state) => {
  updateTopbar(state);
});
