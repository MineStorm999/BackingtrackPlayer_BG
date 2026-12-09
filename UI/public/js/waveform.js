// Audio decoding, peak extraction and layered waveform rendering.
// Decoding is async and cached in-memory for the lifetime of the page.

import { volumeToLinear } from './state.js';

const cache = new Map();
const MAX_CACHE = 40;
let audioCtx = null;

function getCtx() {
  if (!audioCtx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    audioCtx = new Ctor();
  }
  return audioCtx;
}

const BUCKETS = 720;

export async function decodeTrack(url) {
  if (cache.has(url)) return cache.get(url);
  const promise = (async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    const ctx = getCtx();
    const audio = await ctx.decodeAudioData(buf.slice(0));
    const numChannels = audio.numberOfChannels;
    const channels = [];
    for (let ch = 0; ch < numChannels; ch++) {
      const data = audio.getChannelData(ch);
      const peaks = new Float32Array(BUCKETS);
      if (data.length === 0) {
        channels.push(peaks);
        continue;
      }
      const block = Math.max(1, Math.ceil(data.length / BUCKETS));
      for (let i = 0; i < BUCKETS; i++) {
        let max = 0;
        const start = i * block;
        const end = Math.min(start + block, data.length);
        for (let j = start; j < end; j++) {
          const v = Math.abs(data[j]);
          if (v > max) max = v;
        }
        peaks[i] = max;
      }
      channels.push(peaks);
    }
    return {
      channelCount: numChannels,
      duration: audio.duration,
      sampleRate: audio.sampleRate,
      channels,
      url,
    };
  })();
  if (cache.size >= MAX_CACHE) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(url, promise);
  try {
    return await promise;
  } catch (err) {
    cache.delete(url);
    throw err;
  }
}

export function formatDuration(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Deterministic, high-contrast channel colors
export const CHANNEL_COLORS = [
  '#ff4fc3', '#7a3ff2', '#ffb300', '#00b8d4',
  '#27ae60', '#ff5a3c', '#e84393', '#2d98da',
  '#6c5ce7', '#00cec9', '#fdcb6e', '#e17055',
  '#a29bfe', '#55efc4', '#fab1a0', '#74b9ff',
];

export function channelColor(i) {
  return CHANNEL_COLORS[i % CHANNEL_COLORS.length];
}

// Draw the layered waveform. Unrouted channels drawn first (back, low alpha),
// routed channels drawn on top with high alpha. Returns nothing.
export function drawWaveform(canvas, decoded, routing) {
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 600;
  const cssHeight = canvas.clientHeight || 96;
  if (cssWidth === 0 || cssHeight === 0) return;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  // subtle gridlines
  ctx.strokeStyle = 'rgba(122, 63, 242, 0.10)';
  ctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75]) {
    const x = Math.round(frac * cssWidth) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, cssHeight);
    ctx.stroke();
  }

  const mid = cssHeight / 2;
  const half = cssHeight / 2 - 4;
  const n = decoded.channels.length;
  const isRouted = [];
  for (let i = 0; i < n; i++) {
    const row = Array.isArray(routing && routing[i]) ? routing[i] : [];
    isRouted[i] = row.length > 0;
  }

  // unrouted channels first (back layer)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const routed = isRouted[i];
      if (pass === 0 && routed) continue;
      if (pass === 1 && !routed) continue;
      const peaks = decoded.channels[i];
      ctx.beginPath();
      ctx.moveTo(0, mid);
      for (let b = 0; b < BUCKETS; b++) {
        const x = (b / (BUCKETS - 1)) * (cssWidth - 1);
        const y = mid - peaks[b] * half;
        ctx.lineTo(x, y);
      }
      // close back along the mirrored bottom edge
      for (let b = BUCKETS - 1; b >= 0; b--) {
        const x = (b / (BUCKETS - 1)) * (cssWidth - 1);
        const y = mid + peaks[b] * half;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      const color = channelColor(i);
      ctx.fillStyle = hexA(color, routed ? 0.85 : 0.22);
      ctx.fill();
      if (routed) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    }
  }
}

function hexA(hex, alpha) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Sum the routed input-channel peaks across ALL tracks for one output channel.
// Each track's channels are weighted by that track's linear volume gain.
export function computeOutputPeaks(tracks, outputIndex) {
  const peaks = new Float32Array(BUCKETS);
  let anyRouted = false;
  for (const track of tracks) {
    if (!track || !track.decoded) continue;
    const gain = Number.isFinite(volumeToLinear(track)) ? Math.max(0, volumeToLinear(track)) : 0;
    const routing = Array.isArray(track.routing) ? track.routing : [];
    const ch = track.decoded.channels;
    for (let i = 0; i < ch.length; i++) {
      const row = Array.isArray(routing[i]) ? routing[i] : [];
      if (!row.includes(outputIndex)) continue;
      anyRouted = true;
      const cp = ch[i];
      for (let b = 0; b < BUCKETS; b++) peaks[b] += cp[b] * gain;
    }
  }
  return { peaks, anyRouted };
}

// Draw the 8 output-channel waveforms, once per song, summed across every
// track's routed inputs and scaled by each track's volume (linear gain).
// Returns nothing.
export function drawSongOutputs(canvas, tracks, outputs = 8) {
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 300;
  const cssHeight = canvas.clientHeight || 240;
  if (cssWidth === 0 || cssHeight === 0) return;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  const rowH = cssHeight / outputs;
  for (let o = 0; o < outputs; o++) {
    const { peaks, anyRouted } = computeOutputPeaks(tracks, o);
    drawOutputRow(ctx, cssWidth, rowH, o, peaks, anyRouted);
  }
}

function drawOutputRow(ctx, cssWidth, rowH, o, peaks, routed) {
  const pad = 2;
  const top = o * rowH + pad;
  const height = rowH - pad * 2;
  const mid = top + height / 2;
  const half = height / 2;

  if (o > 0) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, o * rowH + 0.5);
    ctx.lineTo(cssWidth, o * rowH + 0.5);
    ctx.stroke();
  }

  // mid flat baseline
  ctx.strokeStyle = routed ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(cssWidth, mid);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, mid);
  for (let b = 0; b < BUCKETS; b++) {
    const x = (b / (BUCKETS - 1)) * (cssWidth - 1);
    const y = mid - Math.min(1, peaks[b]) * half;
    ctx.lineTo(x, y);
  }
  for (let b = BUCKETS - 1; b >= 0; b--) {
    const x = (b / (BUCKETS - 1)) * (cssWidth - 1);
    const y = mid + Math.min(1, peaks[b]) * half;
    ctx.lineTo(x, y);
  }
  ctx.closePath();

  if (routed) {
    ctx.fillStyle = 'rgba(255, 106, 213, 0.28)';
    ctx.strokeStyle = 'rgba(255, 106, 213, 0.9)';
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.20)';
  }
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.stroke();
}
