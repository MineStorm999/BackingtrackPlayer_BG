// Centralised app state: root path, editor state, show editor state.

const EDITOR_KEY = 'bg-song-editor-v1';

export const state = {
  rootPath: '',
  rootValid: false,
  tab: 'songs', // 'settings' | 'songs' | 'shows'
  // song editor
  song: {
    id: null,              // identity (path on disk) or null for a new song
    name: '',
    path: null,            // relative path to .song.json (loaded songs)
    saved: false,
    dirty: false,
    tracks: [],            // see makeTrack()
    filter: '',            // unused placeholder, keeps editor tidy
  },
  selected: new Set(),     // track uids selected for bulk edit
  // show editor
  show: {
    id: null,
    name: '',
    path: null,
    saved: false,
    songs: [],             // [{ path, name, trackCount }] in order
  },
  songsList: [],           // [{ name, path, folder, trackCount }]
  showsList: [],           // [{ name, path, songPaths, songCount }]
};

export function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function makeTrack(partial = {}) {
  return {
    uid: partial.uid || uid(),
    path: partial.path || '',                  // relative to song folder ("Tracks/x.wav")
    displayName: partial.displayName || partial.path || 'track',
    volumeDb: partial.volumeDb === undefined ? 0 : partial.volumeDb,  // null => -inf
    muted: partial.muted === undefined ? false : partial.muted,
    routing: Array.isArray(partial.routing)
      ? partial.routing.map((row) => Array.isArray(row) ? [...row] : [])
      : [],
    channelCount: partial.channelCount || 0,
    duration: partial.duration ?? null,
    decoded: partial.decoded ?? null,
    decodeState: partial.decodeState || 'loading', // 'loading' | 'ready' | 'error'
    savedPath: partial.savedPath ?? null,      // original path on disk (loaded songs)
  };
}

export function volumeToLinear(track) {
  if (track.muted) return 0;
  if (track.volumeDb === null || track.volumeDb === undefined) return 0;
  return Math.pow(10, track.volumeDb / 20);
}

export function linearToDb(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round((20 * Math.log10(n)) * 10) / 10;
}

export function formatDb(db) {
  if (db === null || db === undefined) return '-inf';
  const sign = db > 0 ? '+' : '';
  return `${sign}${db.toFixed(1)} dB`;
}

// ---------- persistence of the in-progress song editor  ----------

export function persistEditor() {
  try {
    const snapshot = {
      name: state.song.name,
      path: state.song.path,
      folder: state.song.folder || null,
      tracks: state.song.tracks.map((t) => ({
        uid: t.uid,
        path: t.path,
        displayName: t.displayName,
        volumeDb: t.volumeDb,
        muted: t.muted,
        routing: t.routing,
        channelCount: t.channelCount,
        duration: t.duration,
        decoded: null,
        savedPath: t.savedPath,
      })),
    };
    localStorage.setItem(EDITOR_KEY, JSON.stringify(snapshot));
  } catch { /* storage unavailable */ }
}

export function restoreEditor() {
  try {
    const raw = localStorage.getItem(EDITOR_KEY);
    if (!raw) return;
    const snapshot = JSON.parse(raw);
    state.song = {
      id: snapshot.path || null,
      name: snapshot.name || '',
      path: snapshot.path || null,
      folder: snapshot.folder || null,
      saved: !!snapshot.path,
      dirty: !!(snapshot.name || snapshot.tracks?.length),
      tracks: (snapshot.tracks || []).map((t) => makeTrack({
        uid: t.uid,
        path: t.path,
        displayName: t.displayName,
        volumeDb: t.volumeDb === undefined ? 0 : t.volumeDb,
        muted: t.muted,
        routing: t.routing || [],
        channelCount: t.channelCount || 0,
        duration: t.duration ?? null,
        savedPath: t.savedPath ?? null,
      })),
      filter: '',
    };
  } catch { /* ignore corrupt snapshot */ }
}

export function clearEditor() {
  try { localStorage.removeItem(EDITOR_KEY); } catch { /* ignore */ }
  state.song = { id: null, name: '', path: null, saved: false, dirty: false, tracks: [], filter: '' };
  state.selected.clear();
}

export function markDirty() {
  state.song.dirty = true;
  persistEditor();
  document.dispatchEvent(new CustomEvent('bg:song-dirty'));
}
