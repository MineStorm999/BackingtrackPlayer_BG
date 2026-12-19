// Settings view: root path configuration + library stats.

import { apiClient } from './api.js';
import { state, clearEditor } from './state.js';

function el(id) { return document.getElementById(id); }

export function renderSettings() {
  const input = el('root-path-input');
  input.value = state.rootPath || '';
  const hint = el('settings-status');
  hint.textContent = '';
  hint.className = 'settings-hint';
  refreshStats();
}

async function refreshStats() {
  try {
    const settings = await apiClient.getSettings();
    state.rootPath = settings.rootPath;
    renderRootChip();
    if (settings.rootPath) {
      const [songs, shows] = await Promise.all([apiClient.getSongs(), apiClient.getShows()]);
      state.songsList = songs.songs || [];
      state.showsList = shows.shows || [];
      el('stat-songs').textContent = String(state.songsList.length);
      el('stat-shows').textContent = String(state.showsList.length);
    } else {
      el('stat-songs').textContent = '–';
      el('stat-shows').textContent = '–';
    }
  } catch {
    el('stat-songs').textContent = '–';
    el('stat-shows').textContent = '–';
  }
}

export function renderRootChip() {
  const text = el('root-chip-text');
  const dot = el('root-chip-dot');
  if (state.rootPath) {
    text.textContent = state.rootPath;
    dot.classList.add('ok');
  } else {
    text.textContent = 'No root path';
    dot.classList.remove('ok');
  }
}

export function bindSettings({ showToast }) {
  renderSettings();
  renderRootChip();

  el('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = el('root-path-input');
    const hint = el('settings-status');
    hint.textContent = 'Saving…';
    hint.className = 'settings-hint';
    try {
      const before = state.rootPath;
      const result = await apiClient.saveSettings(input.value.trim());
      state.rootPath = result.rootPath;
      state.rootValid = result.valid;
      el('root-path-input').value = state.rootPath;
      renderRootChip();
      hint.textContent = result.valid ? 'Root path saved and validated.' : 'Saved, but the path could not be resolved.';
      hint.className = result.valid ? 'settings-hint ok' : 'settings-hint err';
      if (before !== state.rootPath) {
        // root changed: editor contents belong to the old root — drop them
        clearEditor();
        showToast('Root path changed. Start fresh.', 'ok');
      }
      refreshStats();
    } catch (err) {
      hint.textContent = err.message;
      hint.className = 'settings-hint err';
      showToast(err.message, 'err');
    }
  });

  el('settings-refresh').addEventListener('click', () => {
    refreshStats();
    showToast('Refreshed.', 'ok');
  });
}
