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
  saveShow: (name, songs) => api('/api/show/save', { method: 'POST', body: { name, songs } }),

  getSongs: () => api('/api/songs'),
  getSong: (path) => api(`/api/song?path=${encodeURIComponent(path)}`),
  ensureSong: (name) => api('/api/songs/ensure', { method: 'POST', body: { name } }),
  saveSong: (name, tracks) => api('/api/song/save', { method: 'POST', body: { name, tracks } }),
  uploadTrack: (file, songName) => {
    const form = new FormData();
    form.append('song', songName);
    form.append('file', file);
    return api('/api/tracks', { method: 'POST', form });
  },
  deleteTrack: (songName, trackPath) => api('/api/tracks/delete', { method: 'POST', body: { song: songName, trackPath } }),
};
