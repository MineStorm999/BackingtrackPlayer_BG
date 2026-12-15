// Settings + path helpers for the BrassGazz Show/Song Creator.
// Keeps every filesystem operation inside the configured root.
const fs = require('fs');
const path = require('path');

const SETTINGS_PATH = path.join(__dirname, '..', 'data', 'settings.json');
const OUT_CHANNEL_COUNT = 8;

function readSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
    const s = JSON.parse(raw);
    return { rootPath: typeof s.rootPath === 'string' ? s.rootPath : '' };
  } catch {
    return { rootPath: '' };
  }
}

function writeSettings(settings) {
  const dir = path.dirname(SETTINGS_PATH);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
}

function getRoot() {
  const { rootPath } = readSettings();
  if (!rootPath) {
    const err = new Error('No root path configured');
    err.status = 428;
    throw err;
  }
  const abs = path.resolve(rootPath);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    throw httpError(400, `Root path does not exist: ${abs}`);
  }
  if (!stat.isDirectory()) {
    throw httpError(400, `Root path is not a directory: ${abs}`);
  }
  return abs;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Strip out anything that could escape the root when joining. */
function resolveInRoot(root, rel) {
  if (typeof rel !== 'string' || rel.length === 0) {
    throw httpError(400, 'Missing path');
  }
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw httpError(400, `Path escapes the configured root: ${rel}`);
  }
  return abs;
}

function safeName(name) {
  const cleaned = String(name || '')
    .trim()
    .replace(/[\\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ');
  if (!cleaned) throw httpError(400, 'Name cannot be empty');
  return cleaned.length > 60 ? cleaned.slice(0, 60).trim() : cleaned;
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function walk(dir, maxDepth, depth, out, skipHidden) {
  if (depth > maxDepth) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (skipHidden && (entry.name.startsWith('.') || entry.name === 'node_modules')) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(abs, maxDepth, depth + 1, out, skipHidden);
    } else if (entry.isFile()) {
      out.push(abs);
    }
  }
}

function relFromRoot(root, abs) {
  return path.relative(root, abs).split(path.sep).join('/');
}

module.exports = {
  OUT_CHANNEL_COUNT,
  SETTINGS_PATH,
  readSettings,
  writeSettings,
  getRoot,
  resolveInRoot,
  safeName,
  ensureDir,
  walk,
  relFromRoot,
  httpError,
};
