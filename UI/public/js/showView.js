// Show view: show list sidebar, show-order editor with song picker and up/down controls.

import { apiClient } from './api.js';
import { state } from './state.js';

function el(id) { return document.getElementById(id); }

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function markShowDirty() {
  const dot = el('show-dirty-dot');
  if (dot) dot.hidden = false;
}

// ---------- data ----------

export async function refreshShowList(showToast) {
  try {
    const data = await apiClient.getShows();
    state.showsList = data.shows || [];
    renderShowList();
  } catch (err) {
    if (showToast) showToast(`Could not load shows: ${err.message}`, 'err');
  }
}

async function loadShow(path, showToast) {
  try {
    const data = await apiClient.getShow(path);
    state.show = {
      id: data.show.path,
      name: data.show.name,
      path: data.show.path,
      saved: true,
      songs: (data.show.songs || []).map((p) => {
        const found = state.songsList.find((s) => s.path === p);
        return { path: p, name: found ? found.name : p.replace(/\.song\.json$/, ''), trackCount: found ? found.trackCount : 0 };
      }),
    };
    el('show-name-input').value = state.show.name;
    renderShowEditor();
    renderShowList();
    if (showToast) showToast(`Loaded show "${data.show.name}"`, 'ok');
  } catch (err) {
    if (showToast) showToast(`Could not load show: ${err.message}`, 'err');
  }
}

function newShow() {
  if (state.show.songs.length && !confirm('Discard unsaved changes?')) return;
  state.show = { id: null, name: '', path: null, saved: false, songs: [] };
  el('show-name-input').value = '';
  renderShowEditor();
  renderShowList();
}

// ---------- rendering ----------

function renderShowList() {
  const list = el('show-list');
  list.innerHTML = '';
  state.showsList.forEach((show) => {
    const li = h('li');
    li.dataset.path = show.path;
    if (state.show.path && show.path === state.show.path) li.classList.add('active');
    const nameEl = h('div', 'name', show.name);
    li.appendChild(nameEl);
    const meta = show.songCount ? `${show.songCount} song${show.songCount === 1 ? '' : 's'}` : '';
    if (meta) li.appendChild(h('span', 'meta', meta));
    li.addEventListener('click', () => loadShow(show.path));
    list.appendChild(li);
  });
  el('show-list-empty').hidden = state.showsList.length > 0;
}

function renderShowEditor() {
  el('show-name-input').value = state.show.name;
  renderSongPicker();
  renderShowOrder();
}

function renderSongPicker() {
  const picker = el('show-song-picker');
  picker.innerHTML = '';
  // map: songPath -> checkbox already in the show
  const inShow = new Set(state.show.songs.map((s) => s.path));
  state.songsList.forEach((song) => {
    const li = h('li');
    const checked = inShow.has(song.path);
    if (checked) li.classList.add('picked');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = checked;
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        if (!state.show.songs.some((s) => s.path === song.path)) {
          state.show.songs.push({ path: song.path, name: song.name, trackCount: song.trackCount });
        }
      } else {
        state.show.songs = state.show.songs.filter((s) => s.path !== song.path);
      }
      markShowDirty();
      renderShowEditor();
    });
    li.append(checkbox, h('span', null, song.name));
    picker.appendChild(li);
  });
  el('show-picker-empty').hidden = state.songsList.length > 0;
}

function renderShowOrder() {
  const list = el('show-order-list');
  list.innerHTML = '';
  state.show.songs.forEach((song, idx) => {
    const li = h('li');
    const textWrap = h('div', null);
    textWrap.appendChild(h('div', 'song-name-text', song.name));
    textWrap.appendChild(h('div', 'song-path', song.path));
    const btns = h('div', 'order-btns');
    const up = h('button', null, '↑');
    up.type = 'button';
    up.title = 'Move up';
    up.disabled = idx === 0;
    up.addEventListener('click', () => {
      if (idx === 0) return;
      [state.show.songs[idx - 1], state.show.songs[idx]] = [state.show.songs[idx], state.show.songs[idx - 1]];
      markShowDirty();
      renderShowEditor();
    });
    const down = h('button', null, '↓');
    down.type = 'button';
    down.title = 'Move down';
    down.disabled = idx === state.show.songs.length - 1;
    down.addEventListener('click', () => {
      if (idx === state.show.songs.length - 1) return;
      [state.show.songs[idx + 1], state.show.songs[idx]] = [state.show.songs[idx], state.show.songs[idx + 1]];
      markShowDirty();
      renderShowEditor();
    });
    const remove = h('button', 'remove', '×');
    remove.type = 'button';
    remove.title = 'Remove from show';
    remove.addEventListener('click', () => {
      state.show.songs = state.show.songs.filter((s) => s.path !== song.path);
      markShowDirty();
      renderShowEditor();
    });
    btns.append(up, down, remove);
    li.append(textWrap, btns);
    list.appendChild(li);
  });
  el('show-order-empty').hidden = state.show.songs.length > 0;
}

// ---------- save ----------

async function saveShow(showToast) {
  const name = el('show-name-input').value.trim();
  if (!name) {
    showToast('Name the show before saving.', 'err');
    return false;
  }
  const songPaths = state.show.songs.map((s) => s.path);
  try {
    const result = await apiClient.saveShow(name, songPaths, state.show.path);
    state.show.name = result.name;
    state.show.path = result.path;
    state.show.saved = true;
    el('show-name-input').value = result.name;
    showToast(`Saved show "${result.name}"`, 'ok');
    await refreshShowList(showToast);
    return true;
  } catch (err) {
    showToast(`Save failed: ${err.message}`, 'err');
    return false;
  }
}

// ---------- wiring ----------

export function bindShowView({ showToast }) {
  el('new-show-btn').addEventListener('click', () => newShow());

  el('show-name-input').addEventListener('input', (e) => {
    state.show.name = e.target.value;
    markShowDirty();
  });

  el('save-show-btn').addEventListener('click', () => saveShow(showToast));
  el('refresh-show-btn').addEventListener('click', () => Promise.all([refreshShowList(showToast), refreshSongListCompat()]));

  refreshShowList(showToast);
  refreshSongListCompat();
  renderShowEditor();
  renderShowList();
}

export async function refreshSongListCompat() {
  // make sure the picker has current songs from the server
  try {
    const data = await apiClient.getSongs();
    state.songsList = data.songs || [];
    renderShowEditor();
  } catch { /* non-fatal */ }
}
