// BrassGazz Show/Song Creator — Express server.
// Single process: serves the static UI + a JSON API.
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const {
  readSettings,
  writeSettings,
  getRoot,
  resolveInRoot,
  safeName,
  relFromRoot,
  httpError,
} = require('./lib/paths');
const {
  listShows,
  listSongs,
  readSong,
  writeSong,
  ensureSongDir,
  readShow,
  writeShow,
} = require('./lib/store');

const PORT = process.env.PORT || 4173;
const PUBLIC_DIR = path.join(__dirname, 'public');
const API_PREFIX = '/api';
const AUDIO_EXTENSIONS = new Set([
  '.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.mp4', '.wma',
]);
const MAX_AUDIO_BYTES = 250 * 1024 * 1024;

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(PUBLIC_DIR));

function audioContentType(absPath) {
  const ext = path.extname(absPath).toLowerCase();
  const map = {
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/opus',
    '.mp4': 'video/mp4',
    '.wma': 'audio/x-ms-wma',
  };
  return map[ext] || 'application/octet-stream';
}

// --- settings -------------------------------------------------------------

app.get(`${API_PREFIX}/settings`, (req, res) => {
  const { rootPath } = readSettings();
  let exists = false;
  if (rootPath) {
    try {
      exists = fs.statSync(path.resolve(rootPath)).isDirectory();
    } catch {
      exists = false;
    }
  }
  res.json({ rootPath, exists });
});

app.post(`${API_PREFIX}/settings`, (req, res) => {
  const rootPath = req.body && typeof req.body.rootPath === 'string' ? req.body.rootPath.trim() : '';
  if (!rootPath) return res.status(400).json({ error: 'rootPath is required' });
  const abs = path.resolve(rootPath);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    return res.status(400).json({ error: `Path does not exist: ${abs}` });
  }
  if (!stat.isDirectory()) {
    return res.status(400).json({ error: `Path is not a directory: ${abs}` });
  }
  writeSettings({ rootPath: abs });
  res.json({ rootPath: abs, valid: true });
});

// --- shows ----------------------------------------------------------------

app.get(`${API_PREFIX}/shows`, (req, res) => {
  try {
    const root = getRoot();
    res.json({ shows: listShows(root) });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

app.get(`${API_PREFIX}/show`, (req, res) => {
  try {
    const root = getRoot();
    const rel = req.query.path;
    if (!rel) return res.status(400).json({ error: 'path is required' });
    res.json({ show: readShow(root, rel) });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

app.post(`${API_PREFIX}/show/save`, (req, res) => {
  try {
    const root = getRoot();
    const name = req.body && req.body.name;
    const songs = req.body && req.body.songs;
    const showPath = req.body && req.body.path;
    const out = writeShow(root, { name, songs, showPath });
    res.json(out);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

// --- songs ----------------------------------------------------------------

app.get(`${API_PREFIX}/songs`, (req, res) => {
  try {
    const root = getRoot();
    res.json({ songs: listSongs(root) });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

app.get(`${API_PREFIX}/song`, (req, res) => {
  try {
    const root = getRoot();
    const rel = req.query.path;
    if (!rel) return res.status(400).json({ error: 'path is required' });
    const song = readSong(root, rel);
    // attach an absolute-safe audio URL builder contract
    const songFolder = path.posix.dirname(song.path);
    song.tracks = song.tracks.map((t) => ({ ...t, audioUrl: `/api/audio?song=${encodeURIComponent(songFolder)}&track=${encodeURIComponent(t.path)}` }));
    res.json({ song });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

app.post(`${API_PREFIX}/songs/ensure`, (req, res) => {
  try {
    const root = getRoot();
    const name = req.body && req.body.name;
    if (!name) return res.status(400).json({ error: 'name is required' });
    const folder = req.body && req.body.folder;
    const { name: safe, folder: f } = ensureSongDir(root, name, folder);
    res.json({ name: safe, folder: f });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

app.post(`${API_PREFIX}/song/save`, (req, res) => {
  try {
    const root = getRoot();
    const name = req.body && req.body.name;
    const tracks = req.body && req.body.tracks;
    const songPath = req.body && req.body.path;
    const out = writeSong(root, { name, tracks, songPath });
    res.json(out);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

// --- track upload / delete -------------------------------------------------

function uniqueAudioFilename(dir, filename) {
  const ext = path.extname(filename).toLowerCase();
  const base = path.basename(filename, path.extname(filename)).trim() || 'track';
  const cleanedBase = base.replace(/[\\\/:*?"<>|]/g, '_');
  let candidate = `${cleanedBase}${ext}`;
  let i = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${cleanedBase}_${i}${ext}`;
    i += 1;
  }
  return candidate;
}

const UPLOAD_TMP_DIR = path.join(__dirname, 'data', 'uploads');

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
        cb(null, UPLOAD_TMP_DIR);
      } catch (e) {
        cb(e);
      }
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const base = path.basename(file.originalname || 'track', path.extname(file.originalname || '')).replace(/[\\/:*?"<>|]/g, '_').trim() || 'track';
      cb(null, `${Date.now()}_${base}${ext}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) {
      return cb(httpError(400, `Unsupported audio type: ${ext || '(none)'}`));
    }
    cb(null, true);
  },
  limits: { fileSize: MAX_AUDIO_BYTES, files: 1 },
});

app.post(`${API_PREFIX}/tracks`, upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'file is required' });
    const root = getRoot();
    const name = req.body && req.body.song;
    const folder = req.body && req.body.folder;
    const safe = safeName(name || '');
    const folderAbs = folder && typeof folder === 'string' && folder.trim()
      ? resolveInRoot(root, folder.trim())
      : path.join(root, safe);
    const tracksDir = path.join(folderAbs, 'Tracks');
    fs.mkdirSync(tracksDir, { recursive: true });
    const clean = uniqueAudioFilename(tracksDir, req.file.originalname || 'track.wav');
    const target = path.join(tracksDir, clean);
    try {
      fs.renameSync(req.file.path, target);
    } catch (e) {
      if (e && e.code === 'EXDEV') {
        fs.copyFileSync(req.file.path, target);
        fs.unlinkSync(req.file.path);
      } else {
        throw e;
      }
    }
    const out = {
      file: clean,
      folder: folder && typeof folder === 'string' && folder.trim() ? folder.trim() : safe,
      path: `Tracks/${clean}`,
      relToRoot: relFromRoot(root, target),
      originalName: req.file.originalname,
    };
    res.json(out);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

app.post(`${API_PREFIX}/tracks/delete`, (req, res) => {
  try {
    const root = getRoot();
    const name = req.body && req.body.song;
    const trackPath = req.body && req.body.trackPath;
    if (!name || !trackPath) return res.status(400).json({ error: 'song and trackPath are required' });
    const folder = req.body && req.body.folder;
    const safe = safeName(name);
    const rel = path.posix.join(folder && typeof folder === 'string' && folder.trim() ? folder.trim() : safe, trackPath);
    const abs = resolveInRoot(root, rel);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: `Track not found: ${trackPath}` });
    fs.unlinkSync(abs);
    res.json({ ok: true });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

// --- audio serving -----------------------------------------------------------

app.get(`${API_PREFIX}/audio`, (req, res) => {
  try {
    const root = getRoot();
    const song = req.query.song;
    const track = req.query.track;
    if (!song || !track) return res.status(400).json({ error: 'song and track are required' });
    const songAbs = resolveInRoot(root, song);
    if (!fs.existsSync(songAbs)) return res.status(404).json({ error: `Song not found: ${song}` });
    const songDir = fs.statSync(songAbs).isDirectory() ? songAbs : path.dirname(songAbs);
    const trackAbs = path.resolve(songDir, track);
    if (trackAbs !== root && !trackAbs.startsWith(root + path.sep)) {
      return res.status(400).json({ error: `Track path escapes the configured root: ${track}` });
    }
    if (!fs.existsSync(trackAbs)) return res.status(404).json({ error: `Track not found: ${track}` });
    const stat = fs.statSync(trackAbs);
    res.set('Last-Modified', stat.mtime.toUTCString());
    res.set('Content-Length', String(stat.size));
    res.set('Cache-Control', 'no-store');
    res.set('Content-Type', audioContentType(trackAbs));
    res.sendFile(trackAbs);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

// --- 404 / errors ---------------------------------------------------------

// SPA fallback for static routes
app.get('*', (req, res) => {
  if (req.path.startsWith(`${API_PREFIX}/`)) {
    return res.status(404).json({ error: 'Unknown API route' });
  }
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  res.status(status).json({ error: err.message || 'Internal error' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`BrassGazz Show/Song Creator running at http://localhost:${PORT}`);
  });
}

module.exports = app;
