// BrassGazz Show/Song Creator — bootstrap.

import { state, restoreEditor } from './state.js';
import { apiClient } from './api.js';
import { bindSettings, renderRootChip } from './settingsView.js';
import { bindSongView, refreshSongList } from './songView.js';
import { bindShowView, refreshShowList, refreshSongListCompat } from './showView.js';

function el(id) { return document.getElementById(id); }

function showToast(message, kind = 'ok') {
  const box = el('toasts');
  const toast = document.createElement('div');
  toast.className = `toast ${kind}`;
  toast.textContent = message;
  box.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(4px)';
    toast.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
    setTimeout(() => toast.remove(), 320);
  }, 3400);
}

function navigate(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.view').forEach((view) => {
    view.classList.toggle('active', view.id === `view-${tab}`);
  });
  // auto-refresh already-present songs/shows whenever their tab is (re)entered
  if (tab === 'songs') refreshSongList(showToast);
  if (tab === 'shows') { refreshShowList(showToast); refreshSongListCompat(); }
}

function wireTabs() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.tab));
  });
  el('root-chip-btn').addEventListener('click', () => navigate('settings'));
}

async function boot() {
  wireTabs();

  // editor snapshot restore
  restoreEditor();

  // root path from server
  try {
    const settings = await apiClient.getSettings();
    state.rootPath = settings.rootPath || '';
    if (!state.rootPath) navigate('settings');
  } catch {
    state.rootPath = '';
  }
  renderRootChip();

  bindTabs();
  navigate(state.rootPath ? 'songs' : 'settings');
}

function bindTabs() {
  bindSettings({ showToast });
  bindSongView({ showToast });
  bindShowView({ showToast });
}

boot().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('boot failed', err);
  showToast(`Startup error: ${err.message}`, 'err');
});
