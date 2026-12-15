// Discovery + persistence of shows and songs under the configured root.
const fs = require('fs');
const path = require('path');
const {
  OUT_CHANNEL_COUNT,
  walk,
  relFromRoot,
  resolveInRoot,
  safeName,
  httpError,
} = require('./paths');

function listShows(root) {
  const shows = [];
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.show.json')) {
      const abs = path.join(root, entry.name);
      try {
        const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
        if (parsed && typeof parsed.name === 'string') {
          shows.push({
            name: parsed.name,
            path: entry.name,
            songPaths: Array.isArray(parsed.songs) ? parsed.songs : [],
            songCount: Array.isArray(parsed.songs) ? parsed.songs.length : 0,
          });
        }
      } catch {
        // skip invalid show file, keep listing the valid ones
      }
    }
  }
  shows.sort((a, b) => a.name.localeCompare(b.name));
  return shows;
}

function listSongs(root) {
  const files = [];
  walk(root, 4, 0, files, true);
  const songs = [];
  for (const abs of files) {
    if (!abs.toLowerCase().endsWith('.song.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
      if (!parsed || typeof parsed.name !== 'string') continue;
      const rel = relFromRoot(root, abs);
      const trackCount = Array.isArray(parsed.tracks) ? parsed.tracks.length : 0;
      songs.push({
        name: parsed.name,
        path: rel,
        folder: path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel),
        trackCount,
      });
    } catch {
      // skip invalid song file
    }
  }
  songs.sort((a, b) => a.name.localeCompare(b.name));
  return songs;
}

function readSong(root, relPath) {
  const abs = resolveInRoot(root, relPath);
  if (!fs.existsSync(abs)) throw httpError(404, `Song file not found: ${relPath}`);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw httpError(400, `Song file ${relPath} is not valid JSON: ${e.message}`);
  }
  if (!parsed || typeof parsed.name !== 'string') {
    throw httpError(400, `Song file ${relPath} is missing a name`);
  }
  if (!Array.isArray(parsed.tracks)) {
    throw httpError(400, `Song file ${relPath} is missing a tracks array`);
  }
  const dir = path.posix.dirname(relPath);
  const tracks = parsed.tracks.map((t) => {
    return {
      path: t.path,
      relToRoot: relFromRoot(root, path.join(root, dir, t.path)).split(path.sep).join('/'),
      volume: Number(t.volume) || 0,
      routing: Array.isArray(t.routing) ? t.routing : [],
    };
  });
  return {
    name: parsed.name,
    path: relPath,
    folder: dir === '.' ? '' : dir,
    tracks,
  };
}

function writeSong(root, { name, tracks, songPath }) {
  if (!name) throw httpError(400, 'Song name is required');
  if (!Array.isArray(tracks) || tracks.length === 0) throw httpError(400, 'Song needs at least one track');
  const safe = safeName(name);
  let jsonAbs;
  let dir;
  if (typeof songPath === 'string' && songPath.trim()) {
    // keep an already-present song where it already lives
    jsonAbs = resolveInRoot(root, songPath.trim());
    dir = path.dirname(jsonAbs);
  } else {
    dir = path.join(root, safe);
    jsonAbs = path.join(dir, `${safe}.song.json`);
  }
  fs.mkdirSync(dir, { recursive: true });

  const outTracks = [];
  for (const t of tracks) {
    if (!t || typeof t.path !== 'string' || t.path.length === 0) {
      throw httpError(400, 'Track is missing a path');
    }
    // track path is relative to the song folder (e.g. "Tracks/xxx.wav")
    const abs = path.join(dir, t.path);
    resolveInRoot(root, relFromRoot(root, abs));
    if (!fs.existsSync(abs)) {
      throw httpError(400, `Track file not found: ${t.path}`);
    }
    const routing = Array.isArray(t.routing) ? t.routing : [];
    // sanitize routing: numbers 0..7, rows
    const cleanRouting = routing.map((row) => {
      if (!Array.isArray(row)) return [];
      return row.filter((id) => Number.isInteger(id) && id >= 0 && id < OUT_CHANNEL_COUNT);
    });
    const volume = Number.isFinite(Number(t.volume)) ? Number(t.volume) : 0;
    outTracks.push({ path: t.path, volume, routing: cleanRouting });
  }

  const payload = { name: String(name).trim(), tracks: outTracks };
  fs.writeFileSync(jsonAbs, JSON.stringify(payload, null, 4) + '\n', 'utf8');
  return { name: String(name).trim(), path: relFromRoot(root, jsonAbs) };
}

function ensureSongDir(root, name, folder) {
  const safe = safeName(name);
  let folderAbs;
  if (typeof folder === 'string' && folder.trim()) {
    folderAbs = resolveInRoot(root, folder.trim());
  } else {
    folderAbs = path.join(root, safe);
  }
  const tracksDir = path.join(folderAbs, 'Tracks');
  fs.mkdirSync(tracksDir, { recursive: true });
  return { name: safe, folder: relFromRoot(root, folderAbs), tracksDir, jsonPath: path.join(folderAbs, `${safe}.song.json`) };
}

function readShow(root, relPath) {
  const abs = resolveInRoot(root, relPath);
  if (!fs.existsSync(abs)) throw httpError(404, `Show file not found: ${relPath}`);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw httpError(400, `Show file ${relPath} is not valid JSON: ${e.message}`);
  }
  if (!parsed || typeof parsed.name !== 'string') {
    throw httpError(400, `Show file ${relPath} is missing a name`);
  }
  const songs = [];
  for (const s of Array.isArray(parsed.songs) ? parsed.songs : []) {
    if (typeof s !== 'string') continue;
    const songAbs = resolveInRoot(root, s);
    if (!fs.existsSync(songAbs)) continue;
    songs.push(s);
  }
  return { name: parsed.name, path: relPath, songs };
}

function writeShow(root, { name, songs, showPath }) {
  if (!name) throw httpError(400, 'Show name is required');
  if (!Array.isArray(songs) || songs.length === 0) throw httpError(400, 'Show needs at least one song');
  const safe = safeName(name);
  const abs = showPath && typeof showPath === 'string' && showPath.trim()
    ? resolveInRoot(root, showPath.trim())
    : path.join(root, `${safe}.show.json`);
  const songPaths = [];
  for (const s of songs) {
    if (typeof s !== 'string' || s.length === 0) continue;
    resolveInRoot(root, s);
    const songAbs = resolveInRoot(root, s);
    if (!fs.existsSync(songAbs)) throw httpError(400, `Song not found: ${s}`);
    songPaths.push(s);
  }
  const payload = { name: String(name).trim(), songs: songPaths };
  fs.writeFileSync(abs, JSON.stringify(payload, null, 4) + '\n', 'utf8');
  return { name: String(name).trim(), path: relFromRoot(root, abs) };
}

module.exports = {
  listShows,
  listSongs,
  readSong,
  writeSong,
  ensureSongDir,
  readShow,
  writeShow,
};
