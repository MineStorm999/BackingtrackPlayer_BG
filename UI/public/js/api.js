// Thin API client shared by all views.

export async function api(path, { method = 'GET', body, form } = {}) {
  const options = { method };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  if (form !== undefined) {
    options.body = form; // multipart/form-data — browser sets the boundary
  }
  let res;
  try {
    res = await fetch(path, options);
  } catch (e) {
    throw new Error(`Network error: ${e.message}`);
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const msg = (data && data.error) || `Request failed with HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

export const apiClient = {
  getSettings: () => api('/api/settings'),
  saveSettings: (rootPath) => api('/api/settings', { method: 'POST', body: { rootPath } }),

  getShows: () => api('/api/shows'),
  getShow: (path) => api(`/api/show?path=${encodeURIComponent(path)}`),
  saveShow: (name, songs, showPath) => api('/api/show/save', { method: 'POST', body: { name, songs, path: showPath } }),

  getSongs: () => api('/api/songs'),
  getSong: (path) => api(`/api/song?path=${encodeURIComponent(path)}`),
  ensureSong: (name, folder) => api('/api/songs/ensure', { method: 'POST', body: { name, folder } }),
  saveSong: (name, tracks, songPath) => api('/api/song/save', { method: 'POST', body: { name, tracks, path: songPath } }),
  uploadTrack: (file, songName, folder) => {
    const form = new FormData();
    form.append('song', songName);
    if (folder) form.append('folder', folder);
    form.append('file', file);
    return api('/api/tracks', { method: 'POST', form });
  },
  deleteTrack: (songName, trackPath, folder) => api('/api/tracks/delete', { method: 'POST', body: { song: songName, trackPath, folder } }),
};
