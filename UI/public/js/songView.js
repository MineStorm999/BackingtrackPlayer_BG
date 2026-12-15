// Song view: song list sidebar, track editor (volume/mute/routing/waveform),
// bulk selection + bulk volume + bulk routing.

import { apiClient } from './api.js';
import {
  state,
  clearEditor,
  makeTrack,
  markDirty,
  persistEditor,
  volumeToLinear,
  formatDb,
} from './state.js';
import { decodeTrack, formatDuration, drawWaveform, drawSongOutputs, channelColor } from './waveform.js';

function el(id) { return document.getElementById(id); }

const ORCH = 8;

// ---------- small DOM helpers ----------

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function notifyDirty() {
  markDirty();
  renderDirtyDot();
}

function renderDirtyDot() {
  el('dirty-dot').hidden = !state.song.dirty;
}

// ---------- song list ----------

export async function refreshSongList(showToast) {
  try {
    const data = await apiClient.getSongs();
    state.songsList = data.songs || [];
    renderSongList();
  } catch (err) {
    if (showToast) showToast(`Could not load songs: ${err.message}`, 'err');
  }
}

function renderSongList() {
  const list = el('song-list');
  list.innerHTML = '';
  state.songsList.forEach((song) => {
    const li = h('li');
    li.dataset.path = song.path;
    if (state.song.path && song.path === state.song.path) li.classList.add('active');
    const meta = song.trackCount ? `${song.trackCount} track${song.trackCount === 1 ? '' : 's'}` : '';
    const titleWrap = h('div');
    const nameEl = h('div', 'name', song.name);
    titleWrap.appendChild(nameEl);
    li.appendChild(titleWrap);
    if (meta) li.appendChild(h('span', 'meta', meta));
    li.addEventListener('click', () => loadSong(song.path));
    list.appendChild(li);
  });
  el('song-list-empty').hidden = state.songsList.length > 0;
}

async function loadSong(path, showToast) {
  try {
    const data = await apiClient.getSong(path);
    state.song = {
      id: data.song.path,
      name: data.song.name,
      path: data.song.path,
      folder: data.song.folder || data.song.path.split('/').slice(0, -1).join('/'),
      saved: true,
      dirty: false,
      filter: '',
      tracks: (data.song.tracks || []).map((t) => {
        const n = Number(t.volume);
        const volumeDb = !Number.isFinite(n) || n <= 0 ? null : Math.round((20 * Math.log10(n)) * 10) / 10;
        return makeTrack({
          path: t.path,
          displayName: t.displayName || (t.path || '').split('/').pop(),
          volumeDb,
          muted: false,
          routing: Array.isArray(t.routing) ? t.routing : [],
          savedPath: t.path,
        });
      }),
    };
    state.selected.clear();
    el('song-name-input').value = state.song.name;
    renderTracks();
    await refreshWaveforms();
    updateBulkBar();
    renderSongList();
    renderDirtyDot();
    persistEditor();
    if (showToast) showToast(`Loaded ${data.song.name}`, 'ok');
  } catch (err) {
    if (showToast) showToast(`Could not load song: ${err.message}`, 'err');
  }
}

function newSong() {
  if (state.song.dirty && !confirm('Discard unsaved changes?')) return;
  clearEditor();
  state.song.folder = null;
  el('song-name-input').value = '';
  renderTracks();
  updateBulkBar();
  renderDirtyDot();
  renderSongList();
}

// ---------- tracks ----------

function trackFolder() {
  if (state.song.folder) return state.song.folder;
  if (state.song.path) {
    const dir = state.song.path.split('/').slice(0, -1).join('/');
    return dir || state.song.name;
  }
  return state.song.name;
}

function trackUrl(track) {
  return `/api/audio?song=${encodeURIComponent(trackFolder())}&track=${encodeURIComponent(track.path)}`;
}

function renderTracks() {
  const list = el('track-list');
  list.innerHTML = '';
  state.song.tracks.forEach((track) => {
    const card = document.createElement('article');
    card.className = 'track-card';
    card.dataset.uid = track.uid;

    // head
    const head = h('div', 'track-head');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'track-select';
    checkbox.title = 'Select track';
    checkbox.checked = state.selected.has(track.uid);
    const nameEl = h('div', 'track-name', track.displayName);
    const metaEl = h('div', 'track-meta', track.channelCount ? `${track.channelCount} ch` : '');
    const volBox = h('div', 'track-vol');
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '-60';
    slider.max = '10';
    slider.step = '0.5';
    slider.title = 'Volume (dB)';
    slider.value = track.volumeDb === null || track.volumeDb === undefined ? -60 : track.volumeDb;
    const dbValue = h('span', 'db-value', track.muted ? 'Muted' : formatDb(track.volumeDb));
    const muteBtn = h('button', 'mute-btn', track.muted ? 'Muted' : 'Mute');
    muteBtn.type = 'button';
    muteBtn.classList.toggle('active', track.muted);
    const delBtn = h('button', 'icon-btn track-delete', '×');
    delBtn.type = 'button';
    delBtn.title = 'Remove track';
    volBox.append(slider, dbValue, muteBtn, delBtn);
    head.append(checkbox, nameEl, metaEl, volBox);

    // waveform: left = inputs, right = outputs
    const wrap = h('div', 'waveform-wrap');
    const inputsCol = h('div', 'waveform-col');
    inputsCol.appendChild(h('div', 'waveform-col-title', 'Inputs'));
    const canvas = document.createElement('canvas');
    canvas.className = 'input-canvas';
    inputsCol.appendChild(canvas);
    wrap.append(inputsCol);
    if (!track.decoded && track.decodeState !== 'error') {
      wrap.appendChild(h('div', 'waveform-loading', 'Decoding audio…'));
    }

    // legend
    const legend = h('div', 'legend');

    // matrix
    const matrixWrap = h('div', 'matrix-wrap');
    matrixWrap.appendChild(h('p', 'matrix-label', 'Routing matrix — input channels → 8 output channels'));
    const matrixHost = h('div', 'matrix-host');
    matrixWrap.appendChild(matrixHost);

    card.append(head, wrap, legend, matrixWrap);
    list.appendChild(card);
    track._card = card;

    // events
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.selected.add(track.uid);
      else state.selected.delete(track.uid);
      updateBulkBar();
    });

    slider.addEventListener('input', () => {
      const v = Number(slider.value);
      track.volumeDb = v <= -60 ? null : v;
      if (v <= -60) track.muted = false;
      dbValue.textContent = track.muted ? 'Muted' : formatDb(track.volumeDb);
      notifyDirty();
      updateBulkBar();
      redrawTrackWaveforms(card, track);
      renderSongOutputs();
    });

    muteBtn.addEventListener('click', () => {
      track.muted = !track.muted;
      muteBtn.classList.toggle('active', track.muted);
      muteBtn.textContent = track.muted ? 'Muted' : 'Mute';
      dbValue.textContent = track.muted ? 'Muted' : formatDb(track.volumeDb);
      notifyDirty();
      updateBulkBar();
      redrawTrackWaveforms(card, track);
      renderSongOutputs();
    });

    delBtn.addEventListener('click', () => {
      if (!confirm(`Remove ${track.displayName} from the song?`)) return;
      removeTrack(track.uid);
    });

    renderRoutingMatrix(card, track);
    updateLegend(card, track);
  });
  el('track-list-empty').hidden = state.song.tracks.length > 0;
  renderDirtyDot();
  state.song.tracks.forEach((track) => redrawTrackWaveforms(track._card, track));
  renderSongOutputs();
}

function renderRoutingMatrix(card, track) {
  const host = card.querySelector('.matrix-host');
  host.innerHTML = '';
  const numInput = Math.max(1, track.channelCount || track.routing.length || 1);
  const table = document.createElement('table');
  table.className = 'matrix';
  const headRow = document.createElement('tr');
  headRow.appendChild(h('th', 'in-head', ''));
  for (let o = 0; o < ORCH; o++) headRow.appendChild(h('th', 'out-head', `OUT ${o + 1}`));
  table.appendChild(headRow);
  for (let i = 0; i < numInput; i++) {
    if (!Array.isArray(track.routing[i])) track.routing[i] = [];
    const row = document.createElement('tr');
    row.appendChild(h('th', 'in-head', `IN ${i + 1}`));
    for (let o = 0; o < ORCH; o++) {
      const td = document.createElement('td');
      td.className = 'cell-wrap';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'routing-cell';
      btn.title = `Input ${i + 1} → Out ${o + 1}`;
      btn.classList.toggle('on', track.routing[i].includes(o));
      btn.addEventListener('click', () => {
        const arr = track.routing[i];
        const pos = arr.indexOf(o);
        if (pos >= 0) arr.splice(pos, 1);
        else arr.push(o);
        track.routing[i] = [...arr].sort((a, b) => a - b);
        btn.classList.toggle('on', track.routing[i].includes(o));
        notifyDirty();
        updateLegend(card, track);
        redrawTrackWaveforms(card, track);
        renderSongOutputs();
      });
      td.appendChild(btn);
      row.appendChild(td);
    }
    table.appendChild(row);
  }
  host.appendChild(table);
}

function updateLegend(card, track) {
  const legend = card.querySelector('.legend');
  legend.innerHTML = '';
  const numInput = Math.max(1, track.channelCount || track.routing.length || 1);
  for (let i = 0; i < numInput; i++) {
    const routes = (track.routing[i] || []).slice().sort((a, b) => a - b);
    const chip = h('span', 'legend-chip' + (routes.length ? '' : ' unrouted'));
    const dot = h('span', 'dot');
    dot.style.background = channelColor(i);
    const label = h('span', null, `Ch ${i + 1}`);
    const routesSpan = h('span', 'routes', routes.length ? `→ ${routes.map((o) => `Out ${o + 1}`).join(', ')}` : 'unrouted');
    chip.append(dot, label, routesSpan);
    legend.appendChild(chip);
  }
}

function redrawTrackWaveforms(card, track) {
  if (!card || !track.decoded) return;
  const inputCanvas = card.querySelector('.input-canvas');
  if (inputCanvas) drawWaveform(inputCanvas, track.decoded, track.routing);
}

// The right column renders once per song: the 8 output channels summed
// across every track's routed inputs, scaled by each track's linear volume.
function renderSongOutputs() {
  const canvas = el('song-outputs-canvas');
  const empty = el('outputs-empty');
  if (!canvas || !empty) return;
  const tracks = state.song.tracks.filter((t) => t.decoded);
  if (!tracks.length) {
    empty.hidden = false;
    canvas.classList.add('hidden');
    return;
  }
  empty.hidden = true;
  canvas.classList.remove('hidden');
  drawSongOutputs(canvas, state.song.tracks, ORCH);
}

function trackToSave(track) {
  return {
    path: track.path,
    volume: volumeToLinear(track), // linear float per README; 0 when muted or -inf
    routing: track.routing,
  };
}

function removeTrack(uidValue) {
  const idx = state.song.tracks.findIndex((t) => t.uid === uidValue);
  if (idx < 0) return;
  const [removed] = state.song.tracks.splice(idx, 1);
  state.selected.delete(removed.uid);
  if (removed.savedPath) {
    apiClient.deleteTrack(state.song.name, removed.savedPath, trackFolder()).catch(() => {});
  }
  renderTracks();
  updateBulkBar();
  notifyDirty();
}

// ---------- waveforms ----------

async function refreshWaveforms() {
  for (const track of state.song.tracks) {
    const card = track._card;
    if (!card) continue;
    const loading = card.querySelector('.waveform-loading');
    if (loading) loading.remove();
    const oldErr = card.querySelector('.waveform-error');
    if (oldErr) oldErr.remove();
    try {
      const decoded = await decodeTrack(trackUrl(track));
      track.decoded = decoded;
      track.duration = decoded.duration;
      if (!track.channelCount) track.channelCount = decoded.channelCount;
      while (track.routing.length < decoded.channelCount) track.routing.push([]);
      renderTracks();
      state.selected.forEach((u) => {
        const t = state.song.tracks.find((x) => x.uid === u);
        if (t && t._card) t._card.querySelector('.track-select').checked = true;
      });
      const freshCard = track._card;
      if (freshCard) {
        freshCard.querySelector('.track-meta').textContent = `${decoded.channelCount} ch · ${formatDuration(decoded.duration)}`;
        redrawTrackWaveforms(freshCard, track);
        updateLegend(freshCard, track);
        renderSongOutputs();
      }
    } catch (err) {
      track.decodeState = 'error';
      const freshCard = track._card;
      if (freshCard) {
        const errDiv = h('div', 'waveform-error', `Waveform unavailable: ${err.message}`);
        freshCard.querySelector('.waveform-wrap').appendChild(errDiv);
        freshCard.querySelector('.track-meta').textContent = '? ch · unavailable';
        updateLegend(freshCard, track);
      }
    }
  }
}

// ---------- bulk editing ----------

function updateBulkBar() {
  const count = state.selected.size;
  const total = state.song.tracks.length;
  el('bulk-count').textContent = `${count} of ${total} track${total === 1 ? '' : 's'} selected`;
  el('bulk-select-all').hidden = total === 0 || count === total;
  el('bulk-select-all').disabled = total === 0 || count === total;
  const hasSelection = count > 0;
  el('bulk-volume-slider').disabled = !hasSelection;
  el('bulk-volume-apply').disabled = !hasSelection;
  el('bulk-routing-open').disabled = !hasSelection;
  el('bulk-clear').disabled = !hasSelection;
}

function applyBulkVolume(db) {
  state.song.tracks.forEach((track) => {
    if (!state.selected.has(track.uid)) return;
    track.volumeDb = db;
    track.muted = false;
  });
  renderTracks();
  updateBulkBar();
  notifyDirty();
}

let bulkRoutingState = null;

function openBulkRouting() {
  const selected = state.song.tracks.filter((t) => state.selected.has(t.uid));
  if (!selected.length) return;
  const inputCount = Math.max(...selected.map((t) => Math.max(1, t.channelCount || t.routing.length || 1)));
  const rows = [];
  for (let i = 0; i < inputCount; i++) {
    const union = new Set();
    selected.forEach((t) => (t.routing[i] || []).forEach((o) => union.add(o)));
    rows.push([...union].sort((a, b) => a - b));
  }
  bulkRoutingState = { inputCount, rows };
  el('routing-modal-sub').textContent = `Apply routing to ${selected.length} selected track${selected.length === 1 ? '' : 's'}`;
  renderBulkRoutingModal();
  el('routing-modal').hidden = false;
}

function renderBulkRoutingModal() {
  const body = el('routing-modal-body');
  body.innerHTML = '';
  const table = document.createElement('table');
  table.className = 'matrix';
  const headRow = document.createElement('tr');
  headRow.appendChild(h('th', 'in-head', ''));
  for (let o = 0; o < ORCH; o++) headRow.appendChild(h('th', 'out-head', `OUT ${o + 1}`));
  table.appendChild(headRow);
  for (let i = 0; i < bulkRoutingState.inputCount; i++) {
    const row = document.createElement('tr');
    row.appendChild(h('th', 'in-head', `IN ${i + 1}`));
    for (let o = 0; o < ORCH; o++) {
      const td = document.createElement('td');
      td.className = 'cell-wrap';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'routing-cell';
      btn.classList.toggle('on', bulkRoutingState.rows[i].includes(o));
      btn.addEventListener('click', () => {
        const arr = bulkRoutingState.rows[i];
        const pos = arr.indexOf(o);
        if (pos >= 0) arr.splice(pos, 1);
        else arr.push(o);
        bulkRoutingState.rows[i] = [...arr].sort((a, b) => a - b);
        btn.classList.toggle('on', bulkRoutingState.rows[i].includes(o));
      });
      td.appendChild(btn);
      row.appendChild(td);
    }
    table.appendChild(row);
  }
  body.appendChild(table);
}

function closeBulkRouting() {
  el('routing-modal').hidden = true;
  bulkRoutingState = null;
}

function applyBulkRouting() {
  const selected = state.song.tracks.filter((t) => state.selected.has(t.uid));
  if (!selected.length || !bulkRoutingState) return;
  selected.forEach((track) => {
    const numInput = Math.max(1, track.channelCount || track.routing.length || 1);
    const newRouting = [];
    for (let i = 0; i < numInput; i++) {
      newRouting[i] = bulkRoutingState.rows[i] ? [...bulkRoutingState.rows[i]] : [];
    }
    track.routing = newRouting;
  });
  closeBulkRouting();
  renderTracks();
  notifyDirty();
}

// ---------- save / load ----------

async function saveSong(showToast) {
  const name = el('song-name-input').value.trim();
  if (!name) {
    showToast('Name the song before saving.', 'err');
    return false;
  }
  const tracks = state.song.tracks.map(trackToSave);
  try {
    const result = await apiClient.saveSong(name, tracks, state.song.path);
    state.song.name = result.name;
    state.song.path = result.path;
    state.song.folder = result.path.split('/').slice(0, -1).join('/');
    state.song.saved = true;
    state.song.dirty = false;
    state.song.tracks.forEach((t, i) => {
      t.savedPath = tracks[i].path;
    });
    persistEditor();
    el('song-name-input').value = result.name;
    renderDirtyDot();
    updateBulkBar();
    showToast(`Saved "${result.name}"`, 'ok');
    await refreshSongList(showToast);
    return true;
  } catch (err) {
    showToast(`Save failed: ${err.message}`, 'err');
    return false;
  }
}

async function refreshFromDisk(showToast) {
  if (state.song.path) await loadSong(state.song.path, showToast);
}

async function uploadFiles(files, showToast) {
  const name = el('song-name-input').value.trim();
  if (!name) {
    showToast('Name the song first, then add tracks.', 'err');
    return;
  }
  const folder = trackFolder();
  try {
    const ensured = await apiClient.ensureSong(name, folder);
    if (ensured && ensured.folder) state.song.folder = ensured.folder;
  } catch (err) {
    showToast(`Could not create song folder: ${err.message}`, 'err');
    return;
  }
  for (const file of files) {
    try {
      const result = await apiClient.uploadTrack(file, name, folder);
      if (result.folder) state.song.folder = result.folder;
      state.song.tracks.push(makeTrack({
        path: result.path,
        displayName: result.filename || file.name,
        volumeDb: 0,
        muted: false,
        routing: [],
      }));
      notifyDirty();
    } catch (err) {
      showToast(`Upload failed: ${err.message}`, 'err');
    }
  }
  renderTracks();
  updateBulkBar();
  await refreshWaveforms();
}

// ---------- wiring ----------

export function bindSongView({ showToast }) {
  refreshSongList(showToast);
  el('new-song-btn').addEventListener('click', () => newSong());

  el('song-name-input').addEventListener('input', (e) => {
    state.song.name = e.target.value;
    notifyDirty();
    persistSnapshot();
  });

  el('save-song-btn').addEventListener('click', () => saveSong(showToast));
  el('refresh-song-btn').addEventListener('click', () => refreshFromDisk(showToast));

  const dropZone = el('drop-zone');
  const fileInput = el('track-file-input');
  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      uploadFiles([...e.dataTransfer.files], showToast);
    }
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) {
      uploadFiles([...fileInput.files], showToast);
      fileInput.value = '';
    }
  });

  el('bulk-volume-slider').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    el('bulk-volume-value').textContent = formatDb(v <= -60 ? null : v);
  });
  el('bulk-volume-apply').addEventListener('click', () => {
    const v = Number(el('bulk-volume-slider').value);
    applyBulkVolume(v <= -60 ? null : v);
  });
  el('bulk-select-all').addEventListener('click', () => {
    state.selected.clear();
    state.song.tracks.forEach((t) => state.selected.add(t.uid));
    renderTracks();
    updateBulkBar();
  });
  el('bulk-routing-open').addEventListener('click', openBulkRouting);
  el('bulk-clear').addEventListener('click', () => {
    state.selected.clear();
    renderTracks();
    updateBulkBar();
  });

  el('routing-modal-close').addEventListener('click', closeBulkRouting);
  el('routing-modal-cancel').addEventListener('click', closeBulkRouting);
  el('routing-modal-apply').addEventListener('click', () => {
    applyBulkRouting();
    showToast('Bulk routing applied.', 'ok');
  });
  el('routing-modal').addEventListener('click', (e) => {
    if (e.target === el('routing-modal')) closeBulkRouting();
  });

  if (state.song.name) el('song-name-input').value = state.song.name;
  renderDirtyDot();
  renderTracks();
  updateBulkBar();
  refreshWaveforms();

  // Input waves render at any time: redraw the canvas layer whenever the
  // layout changes (window resize) so they never go stale.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      state.song.tracks.forEach((track) => redrawTrackWaveforms(track._card, track));
      renderSongOutputs();
    }, 150);
  });
}

function persistSnapshot() {
  persistEditor();
}
