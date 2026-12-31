'use strict';
const C = window.CaptionoraCore;
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message || e.error)));
window.addEventListener('unhandledrejection', e => window.__errors.push('promise: ' + (e.reason && e.reason.message || e.reason)));

/* ---------------- Settings ---------------- */
const settings = Object.assign({ appearance: 'dark', style: 'aurora', uiFont: 'Nunito', autoUpdate: false, autosave: true, reduceMotion: false },
  JSON.parse(localStorage.getItem('captionora-settings') || '{}'));
function applySettings() {
  const dark = settings.appearance === 'dark' || (settings.appearance === 'device' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.style = settings.style;
  document.documentElement.dataset.motion = settings.reduceMotion ? 'reduced' : '';
  const ui = C.BUNDLED_FONTS.find(f => f.ui && f.family === settings.uiFont) || C.BUNDLED_FONTS[0];
  settings.uiFont = ui.family;
  document.documentElement.style.setProperty('--ui-font', C.fontStack(ui.family));
  document.documentElement.dataset.uiFont = ui.family;
  localStorage.setItem('captionora-settings', JSON.stringify(settings));
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySettings);

/* ---------------- Project state ---------------- */
function blankProject() {
  return {
    id: C.uid('proj'), name: 'Untitled meme', aspect: '1:1', fit: 'fill', bgMode: 'color', bgColor: '#191926',
    media: { kind: 'template', templateId: 'top-bottom', name: '', src: '', w: 0, h: 0 },
    transform: { flipX: false, flipY: false, rotation: 0, zoom: 1, panX: 0, panY: 0 },
    filters: C.defaultFilters(), layers: [],
    video: { trimStart: 0, trimEnd: null, speed: 1, muted: false, volume: 1, loop: true },
    created: Date.now(), updated: Date.now(),
  };
}
let project = blankProject();
let selectedId = null;
let activePanel = 'templates';
let brush = { mode: 'draw', color: '#ffe93d', size: 0.012 };
let history = C.createHistory(80);
const imgEl = new Image();
const videoEl = $('#videoEl');
let mediaReady = false;
let exportCancel = false;

function size() { return C.canvasSize(project.aspect, project.media.w, project.media.h); }
function selected() { return project.layers.find(l => l.id === selectedId) || null; }
function snapshot() { return C.serializeProject(project); }
function commit() { history.push(snapshot()); refreshUndo(); autosave(); }
function restore(json) {
  project = C.parseProject(json);
  selectedId = null;
  loadMediaElement().then(() => { syncAll(); });
}
function refreshUndo() { $('#undoBtn').disabled = !history.canUndo(); $('#redoBtn').disabled = !history.canRedo(); }
let autosaveTimer = null;
function autosave() {
  if (!settings.autosave) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => { try { localStorage.setItem('captionora-draft', snapshot()); } catch (e) { /* large media: draft skipped */ } }, 400);
}
let toastTimer = null;
function toast(msg) {
  const t = $('#toast'); $('#toastText').textContent = msg; t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3400);
}
$('#toastClose').addEventListener('click', () => { $('#toast').hidden = true; });

/* ---------------- Bundled fonts ----------------
   Whole-app UI font + meme fonts are bundled locally (fonts/*.ttf, OFL/Apache)
   so the app looks the same on every PC, fully offline. Exports wait for the
   real fonts — never a fallback shape. */
let fontsReadyPromise = null;
function ensureFontsLoaded() {
  if (!fontsReadyPromise) {
    const loads = [];
    for (const f of C.BUNDLED_FONTS) {
      loads.push(document.fonts.load(`400 32px "${f.family}"`, 'Captionora 123'));
      loads.push(document.fonts.load(`800 32px "${f.family}"`, 'Captionora 123'));
      loads.push(document.fonts.load(`900 32px "${f.family}"`, 'Captionora 123'));
    }
    fontsReadyPromise = Promise.race([
      Promise.allSettled(loads).then(() => document.fonts.ready),
      new Promise(res => setTimeout(res, 4000)),
    ]).then(() => true);
  }
  return fontsReadyPromise;
}
async function fontProof() {
  await ensureFontsLoaded();
  const cv = document.createElement('canvas'); const c2 = cv.getContext('2d');
  const sample = 'Captionora — Make memes that slap 123';
  c2.font = '400 40px "CaptionoraNoSuchFont", sans-serif';
  const fallbackW = c2.measureText(sample).width;
  return C.BUNDLED_FONTS.map(f => {
    c2.font = `800 40px "${f.family}", sans-serif`;
    const width = c2.measureText(sample).width;
    return { family: f.family, check: document.fonts.check(`800 40px "${f.family}"`, sample),
      width: Math.round(width * 10) / 10, differsFromFallback: Math.abs(width - fallbackW) > 1 };
  });
}

/* ---------------- Templates: original drawn scenes ---------------- */
function grad(ctx, W, H, stops, vertical) {
  const g = vertical ? ctx.createLinearGradient(0, 0, 0, H) : ctx.createLinearGradient(0, 0, W, H);
  stops.forEach(([o, c]) => g.addColorStop(o, c)); return g;
}
function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function starPath(ctx, cx, cy, R, r, points) {
  ctx.beginPath();
  for (let i = 0; i < (points || 5) * 2; i++) {
    const rad = i % 2 ? r : R, a = Math.PI / (points || 5) * i - Math.PI / 2;
    const x = cx + rad * Math.cos(a), y = cy + rad * Math.sin(a);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath();
}
function heartPath(ctx, cx, cy, s) {
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.85);
  ctx.bezierCurveTo(cx - s * 1.5, cy, cx - s * 0.85, cy - s * 1.15, cx, cy - s * 0.35);
  ctx.bezierCurveTo(cx + s * 0.85, cy - s * 1.15, cx + s * 1.5, cy, cx, cy + s * 0.85);
  ctx.closePath();
}
const TEMPLATES = [
  { id: 'top-bottom', name: 'Top / Bottom Caption' }, { id: 'two-panels', name: 'Two Panels' },
  { id: 'four-panel', name: 'Four Panel Comic' }, { id: 'speech', name: 'Speech Bubble' },
  { id: 'breaking', name: 'Breaking News' }, { id: 'wanted', name: 'Wanted Poster' },
  { id: 'vs', name: 'Comparison VS' }, { id: 'quote', name: 'Quote Card' },
  { id: 'reaction', name: 'Reaction Frame' }, { id: 'before-after', name: 'Before / After' },
  { id: 'checklist', name: 'Checklist' }, { id: 'rating', name: 'Rating Stars' },
  { id: 'blank-gradient', name: 'Blank Gradient' }, { id: 'blank-dark', name: 'Blank Dark' },
  { id: 'blank-light', name: 'Blank Light' },
];
function drawTemplate(ctx, W, H, id) {
  const u = Math.min(W, H);
  if (id === 'blank-dark') { ctx.fillStyle = '#171724'; ctx.fillRect(0, 0, W, H); return; }
  if (id === 'blank-light') { ctx.fillStyle = '#f7f7fc'; ctx.fillRect(0, 0, W, H); return; }
  if (id === 'blank-gradient' || id === 'quote') {
    ctx.fillStyle = grad(ctx, W, H, [[0, '#312e81'], [0.55, '#7c3aed'], [1, '#ec4899']]); ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    [[0.82, 0.16, 0.2], [0.12, 0.85, 0.26], [0.65, 0.92, 0.12]].forEach(([x, y, r]) => { ctx.beginPath(); ctx.arc(x * W, y * H, r * u, 0, 7); ctx.fill(); });
    if (id === 'quote') { ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.font = `900 ${u * 0.34}px "Playfair Display", serif`; ctx.textAlign = 'left'; ctx.fillText('“', W * 0.06, H * 0.34); }
    return;
  }
  if (id === 'top-bottom') {
    ctx.fillStyle = grad(ctx, W, H, [[0, '#f59e0b'], [0.5, '#ec4899'], [1, '#7c3aed']], true); ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff7cc'; ctx.beginPath(); ctx.arc(W * 0.5, H * 0.52, u * 0.17, 0, 7); ctx.fill();
    ctx.fillStyle = '#4c1d95'; ctx.beginPath(); ctx.moveTo(0, H); ctx.quadraticCurveTo(W * 0.3, H * 0.62, W * 0.62, H * 0.86); ctx.quadraticCurveTo(W * 0.85, H * 0.7, W, H * 0.88); ctx.lineTo(W, H); ctx.fill();
    ctx.fillStyle = '#2e1065'; ctx.beginPath(); ctx.moveTo(0, H); ctx.quadraticCurveTo(W * 0.45, H * 0.78, W, H); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    [[0.16, 0.3], [0.8, 0.24], [0.68, 0.4]].forEach(([x, y]) => { starPath(ctx, x * W, y * H, u * 0.028, u * 0.012, 4); ctx.fill(); });
    return;
  }
  if (id === 'two-panels' || id === 'before-after') {
    const grey = id === 'before-after';
    ctx.fillStyle = grey ? '#9ca3af' : '#38bdf8'; ctx.fillRect(0, 0, W / 2, H);
    ctx.fillStyle = grey ? '#f59e0b' : '#fb7185'; ctx.fillRect(W / 2, 0, W / 2, H);
    ctx.fillStyle = grey ? '#6b7280' : '#0369a1'; ctx.beginPath(); ctx.arc(W * 0.25, H * 0.42, u * 0.13, 0, 7); ctx.fill();
    ctx.fillStyle = grey ? '#b45309' : '#be123c'; starPath(ctx, W * 0.75, H * 0.42, u * 0.16, u * 0.07); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(W / 2 - 4, 0, 8, H);
    return;
  }
  if (id === 'four-panel') {
    const cols = ['#fde68a', '#a7f3d0', '#bfdbfe', '#fbcfe8'];
    cols.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect((i % 2) * W / 2, Math.floor(i / 2) * H / 2, W / 2, H / 2); });
    ctx.strokeStyle = '#1f2937'; ctx.lineWidth = u * 0.012;
    ctx.strokeRect(u * 0.01, u * 0.01, W - u * 0.02, H - u * 0.02);
    ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    ctx.fillStyle = '#1f2937'; ctx.font = `1000 ${u * 0.07}px "Nunito", sans-serif`; ctx.textAlign = 'left';
    ['1', '2', '3', '4'].forEach((n, i) => ctx.fillText(n, (i % 2) * W / 2 + u * 0.04, Math.floor(i / 2) * H / 2 + u * 0.1));
    return;
  }
  if (id === 'speech') {
    ctx.fillStyle = grad(ctx, W, H, [[0, '#0f766e'], [1, '#134e4a']], true); ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff'; rr(ctx, W * 0.1, H * 0.14, W * 0.8, H * 0.52, u * 0.09); ctx.fill();
    ctx.beginPath(); ctx.moveTo(W * 0.34, H * 0.64); ctx.lineTo(W * 0.34, H * 0.86); ctx.lineTo(W * 0.58, H * 0.64); ctx.fill();
    return;
  }
  if (id === 'breaking') {
    ctx.fillStyle = grad(ctx, W, H, [[0, '#111827'], [1, '#1e3a8a']], true); ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.1)';
    for (let i = 0; i < 5; i++) ctx.fillRect(W * (0.08 + i * 0.18), H * 0.18, W * 0.1, H * 0.5);
    ctx.fillStyle = '#c8102e'; ctx.fillRect(0, H * 0.76, W, H * 0.16);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, H * 0.92, W, H * 0.08);
    return;
  }
  if (id === 'wanted') {
    ctx.fillStyle = '#e8d5ae'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#7c4a21'; ctx.lineWidth = u * 0.014; ctx.strokeRect(u * 0.05, u * 0.05, W - u * 0.1, H - u * 0.1);
    ctx.fillStyle = '#d9c08a'; rr(ctx, W * 0.28, H * 0.3, W * 0.44, H * 0.4, u * 0.02); ctx.fill();
    ctx.strokeStyle = '#7c4a21'; ctx.lineWidth = u * 0.008; rr(ctx, W * 0.28, H * 0.3, W * 0.44, H * 0.4, u * 0.02); ctx.stroke();
    ctx.fillStyle = '#7c4a21'; starPath(ctx, W * 0.5, H * 0.5, u * 0.09, u * 0.04); ctx.fill();
    return;
  }
  if (id === 'vs') {
    ctx.fillStyle = '#2563eb'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W * 0.62, 0); ctx.lineTo(W * 0.38, H); ctx.lineTo(0, H); ctx.fill();
    ctx.fillStyle = '#dc2626'; ctx.beginPath(); ctx.moveTo(W * 0.62, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.lineTo(W * 0.38, H); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(W / 2, H / 2, u * 0.13, 0, 7); ctx.fill();
    ctx.fillStyle = '#111827'; ctx.font = `400 ${u * 0.11}px "Archivo Black", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('VS', W / 2, H / 2 + 2); ctx.textBaseline = 'alphabetic';
    return;
  }
  if (id === 'reaction') {
    ctx.fillStyle = '#facc15'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f97316';
    for (let i = 0; i < 24; i += 2) {
      const a1 = i / 24 * Math.PI * 2, a2 = (i + 1) / 24 * Math.PI * 2, R = Math.max(W, H);
      ctx.beginPath(); ctx.moveTo(W / 2, H / 2); ctx.lineTo(W / 2 + Math.cos(a1) * R, H / 2 + Math.sin(a1) * R); ctx.lineTo(W / 2 + Math.cos(a2) * R, H / 2 + Math.sin(a2) * R); ctx.fill();
    }
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(W / 2, H / 2, u * 0.3, 0, 7); ctx.fill();
    ctx.strokeStyle = '#111827'; ctx.lineWidth = u * 0.012; ctx.stroke();
    return;
  }
  if (id === 'checklist') {
    ctx.fillStyle = '#fdfdf8'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#c7d2fe'; ctx.lineWidth = 2;
    for (let i = 1; i < 9; i++) { ctx.beginPath(); ctx.moveTo(W * 0.08, H * i / 9); ctx.lineTo(W * 0.92, H * i / 9); ctx.stroke(); }
    ctx.strokeStyle = '#ef4444'; ctx.beginPath(); ctx.moveTo(W * 0.16, 0); ctx.lineTo(W * 0.16, H); ctx.stroke();
    return;
  }
  if (id === 'rating') {
    ctx.fillStyle = grad(ctx, W, H, [[0, '#1e1b4b'], [1, '#581c87']], true); ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 5; i++) {
      starPath(ctx, W * (0.18 + i * 0.16), H * 0.62, u * 0.065, u * 0.028);
      ctx.fillStyle = i < 4 ? '#facc15' : 'rgba(255,255,255,.25)'; ctx.fill();
      ctx.strokeStyle = '#facc15'; ctx.lineWidth = 3; ctx.stroke();
    }
    return;
  }
  ctx.fillStyle = '#888'; ctx.fillRect(0, 0, W, H);
}
function templateLayers(id) {
  const T = (text, preset, pos) => C.makeTextLayer(text, preset, pos);
  switch (id) {
    case 'top-bottom': return [T('WHEN THE CODE', 'classic', { y: 0.04, role: 'top' }), T('WORKS FIRST TRY', 'classic', { y: 0.84, role: 'bottom' })];
    case 'two-panels': return [T('Option A', 'pop', { x: 0.04, y: 0.78, w: 0.42, fontSize: 0.055 }), T('Option B', 'pop', { x: 0.54, y: 0.78, w: 0.42, fontSize: 0.055 })];
    case 'four-panel': return [T('It starts…', 'comic', { x: 0.06, y: 0.36, w: 0.38, fontSize: 0.045, color: '#1f2937', stroke: '' }), T('…then this', 'comic', { x: 0.56, y: 0.86, w: 0.38, fontSize: 0.045, color: '#1f2937', stroke: '' })];
    case 'speech': return [T('Say it here!', 'rounded', { x: 0.16, y: 0.3, w: 0.68, color: '#134e4a', stroke: '', fontSize: 0.07 })];
    case 'breaking': return [T('BREAKING', 'news', { x: 0.05, y: 0.79, w: 0.5, align: 'left', fontSize: 0.06 }), T('Local hero discovers snacks', 'minimal', { x: 0.05, y: 0.93, w: 0.9, align: 'left', fontSize: 0.032, color: '#111827', pill: '' })];
    case 'wanted': return [T('WANTED', 'elegant', { y: 0.09, color: '#5b3413', stroke: '', fontSize: 0.1 }), T('For stealing the last slice', 'marker', { y: 0.76, color: '#5b3413', stroke: '', fontSize: 0.045 })];
    case 'vs': return [T('TEAM A', 'pop', { x: 0.03, y: 0.08, w: 0.4 }), T('TEAM B', 'pop', { x: 0.57, y: 0.08, w: 0.4 })];
    case 'quote': return [T('Make it simple, but significant.', 'quote', { x: 0.12, y: 0.4, w: 0.76, fontSize: 0.06, pill: '' }), T('— someone wise', 'quote', { x: 0.12, y: 0.62, w: 0.76, fontSize: 0.035, pill: '' })];
    case 'reaction': return [T('WAIT… WHAT?', 'pop', { y: 0.42, color: '#111827', stroke: '', fontSize: 0.07 })];
    case 'before-after': return [T('BEFORE', 'classic', { x: 0.04, y: 0.06, w: 0.42 }), T('AFTER', 'classic', { x: 0.54, y: 0.06, w: 0.42 })];
    case 'checklist': return [T('✓ Done the thing', 'comic', { x: 0.2, y: 0.2, w: 0.7, align: 'left', color: '#1f2937', stroke: '', fontSize: 0.05 }), T('☐ Nap', 'comic', { x: 0.2, y: 0.42, w: 0.7, align: 'left', color: '#1f2937', stroke: '', fontSize: 0.05 })];
    case 'rating': return [T('Would meme again', 'neon', { y: 0.3, fontSize: 0.065 })];
    default: return [T('Your caption', 'classic', { y: 0.42 })];
  }
}

/* ---------------- Rendering ---------------- */
function mediaElement() {
  if (project.media.kind === 'image' && mediaReady) return imgEl;
  if (project.media.kind === 'video' && mediaReady) return videoEl;
  return null;
}
function drawMedia(ctx, W, H) {
  const el = mediaElement();
  ctx.fillStyle = project.bgColor; ctx.fillRect(0, 0, W, H);
  if (!el) { drawTemplate(ctx, W, H, project.media.templateId || 'top-bottom'); return; }
  const mw = project.media.w || el.videoWidth || el.naturalWidth, mh = project.media.h || el.videoHeight || el.naturalHeight;
  if (!mw || !mh) return;
  const t = project.transform;
  const rotated = t.rotation % 180 !== 0;
  const ew = rotated ? mh : mw, eh = rotated ? mw : mh;
  if (project.fit === 'fit' && project.bgMode === 'blur') {
    ctx.save(); ctx.filter = 'blur(40px) brightness(.75)';
    const s = Math.max(W / ew, H / eh) * 1.15;
    ctx.drawImage(el, (W - ew * s) / 2, (H - eh * s) / 2, ew * s, eh * s); ctx.restore();
  }
  const base = project.fit === 'fill' ? Math.max(W / ew, H / eh) : Math.min(W / ew, H / eh);
  const s = base * t.zoom;
  const dw = mw * s, dh = mh * s;
  ctx.save();
  ctx.filter = C.filterCss(project.filters);
  ctx.translate(W / 2 + t.panX * W, H / 2 + t.panY * H);
  ctx.rotate(t.rotation * Math.PI / 180);
  ctx.scale(t.flipX ? -1 : 1, t.flipY ? -1 : 1);
  ctx.drawImage(el, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}
function wrapText(ctx, text, maxW) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = words[0];
    for (const w of words.slice(1)) {
      if (ctx.measureText(line + ' ' + w).width <= maxW) line += ' ' + w;
      else { lines.push(line); line = w; }
    }
    lines.push(line);
  }
  return lines;
}
function drawTextLayer(ctx, W, H, l) {
  const fs = l.fontSize * W;
  ctx.font = `${l.italic ? 'italic ' : ''}${l.bold ? '900' : '600'} ${fs}px ${l.font}`;
  try { ctx.letterSpacing = (l.letterSpacing || 0) * W + 'px'; } catch (e) {}
  const text = l.uppercase ? String(l.text).toUpperCase() : String(l.text);
  const maxW = l.w * W;
  const lines = wrapText(ctx, text, maxW);
  const lh = fs * 1.12, totalH = lines.length * lh;
  const cx = (l.x + l.w / 2) * W, cy = (l.y + l.h / 2) * H;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate((l.rotation || 0) * Math.PI / 180); ctx.globalAlpha = l.opacity ?? 1;
  if (l.pill) {
    const widest = Math.max(...lines.map(s => ctx.measureText(s).width), 10);
    const pw = Math.min(maxW, widest) + fs * 0.7, ph = totalH + fs * 0.45;
    const px = l.align === 'left' ? -maxW / 2 - fs * 0.1 : l.align === 'right' ? maxW / 2 - pw + fs * 0.1 : -pw / 2;
    ctx.fillStyle = l.pill; rr(ctx, px, -ph / 2, pw, ph, fs * 0.32); ctx.fill();
  }
  ctx.textAlign = l.align || 'center'; ctx.textBaseline = 'middle';
  const tx = l.align === 'left' ? -maxW / 2 : l.align === 'right' ? maxW / 2 : 0;
  lines.forEach((line, i) => {
    const y = -totalH / 2 + lh * (i + 0.5);
    if (l.shadow) { ctx.shadowColor = 'rgba(0,0,0,.65)'; ctx.shadowBlur = fs * l.shadow * 0.35; ctx.shadowOffsetY = fs * 0.05; }
    if (l.stroke && l.strokeWidth) {
      ctx.strokeStyle = l.stroke; ctx.lineWidth = Math.max(1, fs * l.strokeWidth);
      ctx.lineJoin = 'round'; ctx.miterLimit = 2; ctx.strokeText(line, tx, y);
    }
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.fillStyle = l.color; ctx.fillText(line, tx, y);
  });
  ctx.restore();
  try { ctx.letterSpacing = '0px'; } catch (e) {}
}
const STICKERS = [
  { id: 'star', name: 'Star', color: '#facc15' }, { id: 'heart', name: 'Heart', color: '#f43f5e' },
  { id: 'arrow', name: 'Arrow', color: '#22c55e' }, { id: 'bubble', name: 'Speech bubble', color: '#ffffff' },
  { id: 'burst', name: 'Burst', color: '#fb923c' }, { id: 'check', name: 'Check', color: '#22c55e' },
  { id: 'cross', name: 'Cross', color: '#ef4444' }, { id: 'crown', name: 'Crown', color: '#facc15' },
  { id: 'bolt', name: 'Bolt', color: '#fde047' }, { id: 'flame', name: 'Flame', color: '#f97316' },
  { id: 'badge-new', name: 'NEW badge', color: '#ec4899', label: 'NEW' },
  { id: 'badge-lol', name: 'LOL badge', color: '#8b5cf6', label: 'LOL' },
  { id: 'badge-wow', name: 'WOW badge', color: '#0ea5e9', label: 'WOW' },
  { id: 'badge-omg', name: 'OMG badge', color: '#f43f5e', label: 'OMG' },
  { id: 'badge-100', name: '100 badge', color: '#16a34a', label: '100' },
  { id: 'eyes', name: 'Eyes', color: '#ffffff' },
];
function drawStickerShape(ctx, id, color, label, w, h) {
  const u = Math.min(w, h);
  ctx.fillStyle = color; ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = Math.max(2, u * 0.03);
  if (id === 'star') { starPath(ctx, 0, 0, u * 0.48, u * 0.21); ctx.fill(); ctx.stroke(); }
  else if (id === 'heart') { heartPath(ctx, 0, 0, u * 0.42); ctx.fill(); ctx.stroke(); }
  else if (id === 'arrow') {
    ctx.beginPath(); ctx.moveTo(-w * 0.45, -h * 0.14); ctx.lineTo(w * 0.08, -h * 0.14); ctx.lineTo(w * 0.08, -h * 0.36);
    ctx.lineTo(w * 0.46, 0); ctx.lineTo(w * 0.08, h * 0.36); ctx.lineTo(w * 0.08, h * 0.14); ctx.lineTo(-w * 0.45, h * 0.14); ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (id === 'bubble') {
    rr(ctx, -w * 0.46, -h * 0.4, w * 0.92, h * 0.68, u * 0.16); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-w * 0.18, h * 0.26); ctx.lineTo(-w * 0.18, h * 0.48); ctx.lineTo(w * 0.12, h * 0.26); ctx.fill();
    ctx.fillStyle = '#374151';
    [-0.22, 0, 0.22].forEach(x => { ctx.beginPath(); ctx.arc(x * w, -h * 0.06, u * 0.055, 0, 7); ctx.fill(); });
  } else if (id === 'burst') { starPath(ctx, 0, 0, u * 0.5, u * 0.34, 12); ctx.fill(); ctx.stroke(); }
  else if (id === 'check') {
    ctx.strokeStyle = color; ctx.lineWidth = u * 0.17; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(-w * 0.36, 0); ctx.lineTo(-w * 0.1, h * 0.3); ctx.lineTo(w * 0.38, -h * 0.32); ctx.stroke();
  } else if (id === 'cross') {
    ctx.strokeStyle = color; ctx.lineWidth = u * 0.16; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-w * 0.3, -h * 0.3); ctx.lineTo(w * 0.3, h * 0.3); ctx.moveTo(w * 0.3, -h * 0.3); ctx.lineTo(-w * 0.3, h * 0.3); ctx.stroke();
  } else if (id === 'crown') {
    ctx.beginPath(); ctx.moveTo(-w * 0.44, h * 0.32); ctx.lineTo(-w * 0.44, -h * 0.18); ctx.lineTo(-w * 0.18, h * 0.05);
    ctx.lineTo(0, -h * 0.38); ctx.lineTo(w * 0.18, h * 0.05); ctx.lineTo(w * 0.44, -h * 0.18); ctx.lineTo(w * 0.44, h * 0.32); ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (id === 'bolt') {
    ctx.beginPath(); ctx.moveTo(w * 0.08, -h * 0.48); ctx.lineTo(-w * 0.3, h * 0.08); ctx.lineTo(-w * 0.02, h * 0.08);
    ctx.lineTo(-w * 0.1, h * 0.48); ctx.lineTo(w * 0.32, -h * 0.1); ctx.lineTo(w * 0.02, -h * 0.1); ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (id === 'flame') {
    ctx.beginPath(); ctx.moveTo(0, -h * 0.48);
    ctx.bezierCurveTo(w * 0.36, -h * 0.1, w * 0.34, h * 0.2, w * 0.18, h * 0.38);
    ctx.bezierCurveTo(w * 0.05, h * 0.5, -w * 0.2, h * 0.48, -w * 0.3, h * 0.3);
    ctx.bezierCurveTo(-w * 0.44, h * 0.02, -w * 0.16, -h * 0.2, 0, -h * 0.48); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fde047'; heartPath(ctx, 0, h * 0.16, u * 0.16); ctx.fill();
  } else if (id === 'eyes') {
    [-0.24, 0.24].forEach(x => {
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(x * w, 0, w * 0.2, h * 0.3, 0, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#111827'; ctx.beginPath(); ctx.arc(x * w + w * 0.05, h * 0.04, u * 0.07, 0, 7); ctx.fill();
    });
  } else if (label) { // badge
    starPath(ctx, 0, 0, u * 0.5, u * 0.4, 12); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = `400 ${u * 0.3}px "Luckiest Guy", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 2); ctx.textBaseline = 'alphabetic';
  }
}
function drawLayer(ctx, W, H, l, time) {
  if (!C.layerVisibleAt(l, time)) return;
  if (l.type === 'text') return drawTextLayer(ctx, W, H, l);
  if (l.type === 'draw' || l.type === 'blur') return; // handled in stroke pass
  const cx = (l.x + l.w / 2) * W, cy = (l.y + l.h / 2) * H;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate((l.rotation || 0) * Math.PI / 180); ctx.globalAlpha = l.opacity ?? 1;
  const w = l.w * W, h = l.h * H;
  if (l.type === 'sticker') drawStickerShape(ctx, l.sticker, l.color, l.label, w, h);
  else if (l.type === 'emoji') {
    ctx.font = `${Math.min(w, h) * 0.92}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(l.text, 0, 0); ctx.textBaseline = 'alphabetic';
  } else if (l.type === 'shape') {
    ctx.fillStyle = l.color; ctx.strokeStyle = l.color;
    if (l.shape === 'rect') { rr(ctx, -w / 2, -h / 2, w, h, Math.min(w, h) * 0.12); l.filled ? ctx.fill() : (ctx.lineWidth = Math.max(3, w * 0.05), ctx.stroke()); }
    else if (l.shape === 'circle') { ctx.beginPath(); ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, 7); l.filled ? ctx.fill() : (ctx.lineWidth = Math.max(3, w * 0.05), ctx.stroke()); }
    else if (l.shape === 'line') { ctx.lineWidth = Math.max(3, h); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0); ctx.stroke(); }
    else if (l.shape === 'arrow') drawStickerShape(ctx, 'arrow', l.color, '', w, h);
  }
  ctx.restore();
}
function drawStrokes(ctx, W, H, layers, time) {
  const strokes = layers.filter(l => (l.type === 'draw') && C.layerVisibleAt(l, time));
  if (strokes.length) {
    const off = document.createElement('canvas'); off.width = W; off.height = H;
    const o = off.getContext('2d'); o.lineCap = 'round'; o.lineJoin = 'round';
    for (const l of strokes) {
      o.globalCompositeOperation = l.eraser ? 'destination-out' : 'source-over';
      o.strokeStyle = l.color; o.lineWidth = Math.max(1, l.size * W); o.globalAlpha = l.opacity ?? 1;
      o.beginPath();
      (l.points || []).forEach(([x, y], i) => i ? o.lineTo(x * W, y * H) : o.moveTo(x * W, y * H));
      if ((l.points || []).length === 1) o.lineTo(l.points[0][0] * W + 0.1, l.points[0][1] * H);
      o.stroke();
    }
    ctx.drawImage(off, 0, 0);
  }
  // Pixelate brush: redraw patches of what's underneath at low resolution.
  const blurs = layers.filter(l => l.type === 'blur' && C.layerVisibleAt(l, time));
  if (blurs.length) {
    const snap = document.createElement('canvas'); snap.width = W; snap.height = H;
    snap.getContext('2d').drawImage(ctx.canvas, 0, 0);
    ctx.save(); ctx.imageSmoothingEnabled = false;
    for (const l of blurs) {
      const r = l.size * W * 2.2;
      for (const [x, y] of l.points || []) {
        const px = x * W - r, py = y * H - r;
        ctx.drawImage(snap, px, py, r * 2, r * 2, px, py, 6, 6);
        ctx.drawImage(ctx.canvas, px, py, 6, 6, px, py, r * 2, r * 2);
      }
    }
    ctx.restore();
  }
}
function drawScene(ctx, W, H, time) {
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (!mediaElement()) ctx.filter = C.filterCss(project.filters);
  drawMedia(ctx, W, H);
  ctx.restore();
  // Non-stroke layers first in order, strokes composited in their stack position approx:
  // draw in order, flushing stroke groups when a non-stroke layer follows.
  let pending = [];
  const flush = () => { if (pending.length) { drawStrokes(ctx, W, H, pending, time); pending = []; } };
  for (const l of project.layers) {
    if (l.type === 'draw' || l.type === 'blur') pending.push(l);
    else { flush(); drawLayer(ctx, W, H, l, time); }
  }
  flush();
}
const canvas = $('#canvas'), ctx = canvas.getContext('2d');
function currentTime() { return project.media.kind === 'video' ? videoEl.currentTime : null; }
function render() {
  const { width, height } = size();
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  drawScene(ctx, width, height, currentTime());
  drawSelection(width, height);
  fitCanvas();
  $('#canvasInfo').textContent = `${width} × ${height}` + (project.media.name ? ` · ${project.media.name}` : '');
}
function fitCanvas() {
  const stage = $('#stage').getBoundingClientRect();
  const { width, height } = size();
  const availW = Math.max(200, stage.width - 28), availH = Math.max(200, stage.height - 28);
  const s = Math.min(availW / width, availH / height);
  canvas.style.width = Math.floor(width * s) + 'px';
  canvas.style.height = Math.floor(height * s) + 'px';
}
window.addEventListener('resize', fitCanvas);
function layerCorners(l, W, H) {
  const cx = (l.x + l.w / 2) * W, cy = (l.y + l.h / 2) * H;
  const a = (l.rotation || 0) * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  return [[-l.w / 2, -l.h / 2], [l.w / 2, -l.h / 2], [l.w / 2, l.h / 2], [-l.w / 2, l.h / 2]]
    .map(([dx, dy]) => [cx + (dx * W) * cos - (dy * H) * sin, cy + (dx * W) * sin + (dy * H) * cos]);
}
function drawSelection(W, H) {
  const l = selected(); if (!l || l.type === 'draw' || l.type === 'blur') return;
  const pts = layerCorners(l, W, H);
  ctx.save();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, W * 0.003); ctx.setLineDash([W * 0.012, W * 0.008]);
  ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 6;
  ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.stroke();
  ctx.setLineDash([]);
  const handle = (x, y, fill) => { ctx.beginPath(); ctx.arc(x, y, Math.max(9, W * 0.013), 0, 7); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke(); };
  handle(pts[2][0], pts[2][1], '#8b5cf6'); // resize
  const topMid = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
  const cx = (l.x + l.w / 2) * W, cy = (l.y + l.h / 2) * H;
  const dx = topMid[0] - cx, dy = topMid[1] - cy, len = Math.hypot(dx, dy) || 1;
  const rot = [topMid[0] + dx / len * W * 0.05, topMid[1] + dy / len * W * 0.05];
  ctx.beginPath(); ctx.moveTo(topMid[0], topMid[1]); ctx.lineTo(rot[0], rot[1]); ctx.stroke();
  handle(rot[0], rot[1], '#ec4899'); // rotate
  l._handles = { resize: pts[2], rotate: rot };
  ctx.restore();
}

/* ---------------- Panels ---------------- */
const RAIL = [
  ['templates', 'Templates', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'],
  ['media', 'Media', 'M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4M9 9h.01'],
  ['text', 'Text', 'M5 6V4h14v2M12 4v16M9 20h6'],
  ['stickers', 'Stickers', 'M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z'],
  ['draw', 'Draw', 'M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19zM14.5 6.5l3 3'],
  ['filters', 'Filters', 'M4 8h10M18 8h2M4 16h4M12 16h8M14 5v6M8 13v6'],
  ['layers', 'Layers', 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5'],
];
function buildRail() {
  $('#rail').innerHTML = RAIL.map(([id, label, d]) =>
    `<button class="rail-btn ${activePanel === id ? 'active' : ''}" data-panel="${id}" title="${label}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>${label}</button>`).join('');
  $$('#rail .rail-btn').forEach(b => b.addEventListener('click', () => { activePanel = b.dataset.panel; buildRail(); buildPanel(); }));
}
function buildPanel() {
  const el = $('#panelContent');
  if (activePanel === 'templates') {
    el.innerHTML = `<h3 class="panel-title">Templates</h3><p class="panel-sub">Original layouts drawn by Captionora — no copyrighted meme images. Pick one, then make it yours.</p>
      <div class="tpl-grid">${TEMPLATES.map(t => `<button class="tpl-card" data-tpl="${t.id}"><canvas width="220" height="220" data-thumb="${t.id}"></canvas><span>${t.name}</span></button>`).join('')}</div>`;
    $$('#panelContent [data-thumb]').forEach(cv => drawTemplate(cv.getContext('2d'), 220, 220, cv.dataset.thumb));
    $$('#panelContent [data-tpl]').forEach(b => b.addEventListener('click', () => applyTemplate(b.dataset.tpl)));
  } else if (activePanel === 'media') {
    el.innerHTML = `<h3 class="panel-title">Media</h3><p class="panel-sub">Import your own image or video. Drag &amp; drop or paste (Ctrl+V) works anywhere.</p>
      <button class="btn primary" id="importBtn" style="width:100%">Import image or video</button>
      <div class="section">Fit</div>
      <div class="seg" id="fitSeg"><button data-fit="fill" class="${project.fit === 'fill' ? 'active' : ''}">Fill frame</button><button data-fit="fit" class="${project.fit === 'fit' ? 'active' : ''}">Fit whole</button></div>
      <div class="section">Background (when fitted)</div>
      <div class="seg" id="bgSeg"><button data-bg="color" class="${project.bgMode === 'color' ? 'active' : ''}">Color</button><button data-bg="blur" class="${project.bgMode === 'blur' ? 'active' : ''}">Blur fill</button></div>
      <div class="field" style="margin-top:12px"><label>Background color</label><input type="color" id="bgColor" value="${project.bgColor}"></div>
      <div class="section">Transform</div>
      <div class="row"><button class="btn small" id="flipX">Flip ↔</button><button class="btn small" id="flipY">Flip ↕</button><button class="btn small" id="rot90">Rotate 90°</button></div>
      <div class="field" style="margin-top:12px"><label>Crop zoom <span id="zoomVal">${project.transform.zoom.toFixed(2)}×</span></label><input type="range" id="zoomRange" min="50" max="300" value="${project.transform.zoom * 100}"></div>
      <div class="field"><label>Pan left / right</label><input type="range" id="panX" min="-50" max="50" value="${project.transform.panX * 100}"></div>
      <div class="field"><label>Pan up / down</label><input type="range" id="panY" min="-50" max="50" value="${project.transform.panY * 100}"></div>
      <button class="btn ghost" id="clearMedia" style="width:100%">Remove media (back to template)</button>`;
    $('#importBtn').onclick = importMediaDialog;
    $$('#fitSeg button').forEach(b => b.onclick = () => { project.fit = b.dataset.fit; commit(); syncAll(); });
    $$('#bgSeg button').forEach(b => b.onclick = () => { project.bgMode = b.dataset.bg; commit(); syncAll(); });
    $('#bgColor').oninput = e => { project.bgColor = e.target.value; render(); };
    $('#bgColor').onchange = commit;
    $('#flipX').onclick = () => { project.transform.flipX = !project.transform.flipX; commit(); render(); };
    $('#flipY').onclick = () => { project.transform.flipY = !project.transform.flipY; commit(); render(); };
    $('#rot90').onclick = () => { project.transform.rotation = (project.transform.rotation + 90) % 360; commit(); render(); };
    $('#zoomRange').oninput = e => { project.transform.zoom = e.target.value / 100; $('#zoomVal').textContent = project.transform.zoom.toFixed(2) + '×'; render(); };
    $('#zoomRange').onchange = commit;
    $('#panX').oninput = e => { project.transform.panX = e.target.value / 100; render(); }; $('#panX').onchange = commit;
    $('#panY').oninput = e => { project.transform.panY = e.target.value / 100; render(); }; $('#panY').onchange = commit;
    $('#clearMedia').onclick = () => { project.media = { kind: 'template', templateId: project.media.templateId || 'top-bottom', name: '', src: '', w: 0, h: 0 }; mediaReady = false; videoEl.removeAttribute('src'); commit(); syncAll(); };
  } else if (activePanel === 'text') {
    el.innerHTML = `<h3 class="panel-title">Text</h3><p class="panel-sub">Add a caption, then drag it on the canvas. Double-click text to edit it in place.</p>
      <div class="section">Preset styles</div>
      <div class="chip-grid">${Object.entries(C.TEXT_STYLES).map(([id, s]) => `<button class="chip preset-chip" data-style="${id}" style="font-family:${esc(s.font)}">${s.label}</button>`).join('')}</div>
      <button class="btn primary" id="addText" style="width:100%;margin-top:16px">+ Add text layer</button>
      <p class="panel-sub" style="margin-top:10px">${C.BUNDLED_FONTS.length} bundled fonts work offline — pick any of them in Properties when a text layer is selected.</p>
      <div class="section">Quick captions</div>
      <p class="panel-sub">Use the Top / Bottom fields under the canvas for instant classic captions.</p>`;
    $$('#panelContent [data-style]').forEach(b => b.onclick = () => addTextLayer(b.dataset.style));
    $('#addText').onclick = () => addTextLayer('classic');
  } else if (activePanel === 'stickers') {
    const emojis = ['😂', '🤣', '😍', '🔥', '💀', '👀', '🙌', '😎', '🤯', '🥳', '😭', '🫡', '💯', '✨', '🎉', '🍕', '🐸', '🦄'];
    el.innerHTML = `<h3 class="panel-title">Stickers &amp; shapes</h3><p class="panel-sub">Original stickers drawn by Captionora. Click to add, then drag and resize.</p>
      <div class="sticker-grid">${STICKERS.map(s => `<button class="sticker-btn" data-sticker="${s.id}" title="${s.name}"><canvas width="76" height="76" data-sthumb="${s.id}"></canvas></button>`).join('')}</div>
      <div class="section">Shapes</div>
      <div class="chip-grid">${[['rect', 'Rectangle'], ['circle', 'Circle'], ['line', 'Line'], ['arrow', 'Arrow']].map(([id, n]) => `<button class="chip" data-shape="${id}">${n}</button>`).join('')}</div>
      <div class="section">Emoji</div>
      <div class="emoji-grid">${emojis.map(e => `<button class="emoji-btn" data-emoji="${e}">${e}</button>`).join('')}</div>`;
    $$('#panelContent [data-sthumb]').forEach(cv => {
      const s = STICKERS.find(x => x.id === cv.dataset.sthumb), c2 = cv.getContext('2d');
      c2.translate(38, 38); drawStickerShape(c2, s.id, s.color, s.label, 68, 68);
    });
    $$('#panelContent [data-sticker]').forEach(b => b.onclick = () => {
      const s = STICKERS.find(x => x.id === b.dataset.sticker);
      addLayer({ id: C.uid('sticker'), type: 'sticker', sticker: s.id, label: s.label || '', color: s.color, name: s.name, x: 0.4, y: 0.4, w: 0.2, h: 0.2, rotation: 0, visible: true, locked: false, opacity: 1, start: null, end: null });
    });
    $$('#panelContent [data-shape]').forEach(b => b.onclick = () =>
      addLayer({ id: C.uid('shape'), type: 'shape', shape: b.dataset.shape, color: '#8b5cf6', filled: true, name: b.textContent, x: 0.35, y: 0.42, w: 0.3, h: b.dataset.shape === 'line' ? 0.02 : 0.16, rotation: 0, visible: true, locked: false, opacity: 1, start: null, end: null }));
    $$('#panelContent [data-emoji]').forEach(b => b.onclick = () =>
      addLayer({ id: C.uid('emoji'), type: 'emoji', text: b.dataset.emoji, name: 'Emoji ' + b.dataset.emoji, x: 0.42, y: 0.42, w: 0.16, h: 0.16, rotation: 0, visible: true, locked: false, opacity: 1, start: null, end: null }));
  } else if (activePanel === 'draw') {
    el.innerHTML = `<h3 class="panel-title">Draw</h3><p class="panel-sub">Draw on the canvas. The pixelate brush hides faces and private details.</p>
      <div class="seg" id="brushSeg" style="flex-wrap:wrap">
        <button data-brush="draw" class="${brush.mode === 'draw' ? 'active' : ''}">Brush</button>
        <button data-brush="eraser" class="${brush.mode === 'eraser' ? 'active' : ''}">Eraser</button>
        <button data-brush="blur" class="${brush.mode === 'blur' ? 'active' : ''}">Pixelate</button>
        <button data-brush="off" class="${brush.mode === 'off' ? 'active' : ''}">Off</button></div>
      <div class="field" style="margin-top:14px"><label>Brush color</label><input type="color" id="brushColor" value="${brush.color}"></div>
      <div class="chip-grid">${['#ffe93d', '#ffffff', '#111827', '#ef4444', '#22c55e', '#38bdf8', '#ec4899', '#f97316'].map(c => `<button class="chip" data-bcolor="${c}" style="background:${c};width:34px;height:34px;padding:0" title="${c}"></button>`).join('')}</div>
      <div class="field" style="margin-top:14px"><label>Brush size</label><input type="range" id="brushSize" min="2" max="60" value="${brush.size * 1000}"></div>
      <button class="btn ghost" id="clearDraw" style="width:100%">Remove all drawing</button>`;
    $$('#brushSeg button').forEach(b => b.onclick = () => { brush.mode = b.dataset.brush; buildPanel(); updateCursor(); });
    $('#brushColor').oninput = e => brush.color = e.target.value;
    $$('#panelContent [data-bcolor]').forEach(b => b.onclick = () => { brush.color = b.dataset.bcolor; $('#brushColor').value = brush.color; });
    $('#brushSize').oninput = e => brush.size = e.target.value / 1000;
    $('#clearDraw').onclick = () => { project.layers = project.layers.filter(l => l.type !== 'draw' && l.type !== 'blur'); commit(); syncAll(); };
  } else if (activePanel === 'filters') {
    const F = project.filters;
    const slider = (key, label, min, max) => `<div class="field"><label>${label} <span>${F[key]}</span></label><input type="range" data-filter="${key}" min="${min}" max="${max}" value="${F[key]}"></div>`;
    el.innerHTML = `<h3 class="panel-title">Filters</h3><p class="panel-sub">Applied to your photo, video or template scene.</p>
      <div class="chip-grid" id="filterPresets">
        ${[['Original', {}], ['Vivid', { saturation: 160, contrast: 115 }], ['Warm', { sepia: 35, saturation: 120, brightness: 105 }], ['Mono', { grayscale: 100, contrast: 110 }], ['Vintage', { sepia: 60, contrast: 90, brightness: 105 }], ['Cool', { hue: 15, saturation: 115 }], ['Invert', { invert: 100 }], ['Soft', { blur: 2, brightness: 108 }]].map(([n]) => `<button class="chip" data-preset="${n}">${n}</button>`).join('')}
      </div><div style="height:14px"></div>
      ${slider('brightness', 'Brightness', 0, 200)}${slider('contrast', 'Contrast', 0, 200)}${slider('saturation', 'Saturation', 0, 250)}
      ${slider('hue', 'Hue shift', -180, 180)}${slider('blur', 'Blur', 0, 20)}${slider('grayscale', 'Grayscale', 0, 100)}
      ${slider('sepia', 'Sepia', 0, 100)}${slider('invert', 'Invert', 0, 100)}
      <button class="btn ghost" id="resetFilters" style="width:100%">Reset filters</button>`;
    const presets = { Original: {}, Vivid: { saturation: 160, contrast: 115 }, Warm: { sepia: 35, saturation: 120, brightness: 105 }, Mono: { grayscale: 100, contrast: 110 }, Vintage: { sepia: 60, contrast: 90, brightness: 105 }, Cool: { hue: 15, saturation: 115 }, Invert: { invert: 100 }, Soft: { blur: 2, brightness: 108 } };
    $$('#filterPresets .chip').forEach(b => b.onclick = () => { project.filters = Object.assign(C.defaultFilters(), presets[b.dataset.preset]); commit(); buildPanel(); render(); });
    $$('#panelContent [data-filter]').forEach(r => {
      r.oninput = () => { project.filters[r.dataset.filter] = +r.value; r.previousElementSibling.querySelector('span').textContent = r.value; render(); };
      r.onchange = commit;
    });
    $('#resetFilters').onclick = () => { project.filters = C.defaultFilters(); commit(); buildPanel(); render(); };
  } else if (activePanel === 'layers') {
    el.innerHTML = `<h3 class="panel-title">Layers</h3><p class="panel-sub">Top layer is in front. Select a layer to edit it in Properties.</p><div id="layerList"></div>`;
    buildLayerList($('#layerList'));
  }
  updateCursor();
}
function layerName(l) {
  if (l.type === 'text') return '“' + String(l.text).slice(0, 24) + '”';
  if (l.type === 'draw') return l.eraser ? 'Eraser stroke' : 'Brush stroke';
  if (l.type === 'blur') return 'Pixelate stroke';
  return l.name || l.type;
}
function buildLayerList(host) {
  const rows = [...project.layers].reverse();
  host.innerHTML = rows.length ? rows.map(l => `
    <div class="layer-row ${l.id === selectedId ? 'active' : ''} ${l.visible === false ? 'hidden-layer' : ''}" data-layer="${l.id}">
      <span class="name">${esc(layerName(l))}</span>
      <button class="mini-btn" data-act="up" title="Bring forward"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 15l6-6 6 6"/></svg></button>
      <button class="mini-btn" data-act="down" title="Send backward"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg></button>
      <button class="mini-btn" data-act="vis" title="${l.visible === false ? 'Show' : 'Hide'}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button>
      <button class="mini-btn" data-act="lock" title="${l.locked ? 'Unlock' : 'Lock'}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></button>
      <button class="mini-btn" data-act="dup" title="Duplicate"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg></button>
      <button class="mini-btn del" data-act="del" title="Delete layer"><svg viewBox="0 0 14 14"><path d="M2.5 2.5l9 9M11.5 2.5l-9 9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
    </div>`).join('') : '<p class="muted">No layers yet. Add text or a sticker.</p>';
  $$('#layerList .layer-row').forEach(row => {
    row.addEventListener('click', e => {
      const l = project.layers.find(x => x.id === row.dataset.layer); if (!l) return;
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) { selectedId = l.id; syncAll(); return; }
      e.stopPropagation();
      if (act === 'up') project.layers = C.moveLayer(project.layers, l.id, 1);
      if (act === 'down') project.layers = C.moveLayer(project.layers, l.id, -1);
      if (act === 'vis') l.visible = l.visible === false;
      if (act === 'lock') l.locked = !l.locked;
      if (act === 'dup') { const c = C.duplicateLayer(l); project.layers.push(c); selectedId = c.id; }
      if (act === 'del') { project.layers = project.layers.filter(x => x.id !== l.id); if (selectedId === l.id) selectedId = null; }
      commit(); syncAll();
    });
  });
}
function updateCursor() { canvas.classList.toggle('brushing', activePanel === 'draw' && brush.mode !== 'off'); }

/* ---------------- Inspector ---------------- */
const FONTS = C.BUNDLED_FONTS;
function buildInspector() {
  const el = $('#inspectorContent');
  const l = selected();
  if (!l) {
    el.innerHTML = `<h3 class="panel-title">Properties</h3><p class="panel-sub">Select a layer on the canvas, or start here:</p>
      <button class="btn primary" id="inspAddText" style="width:100%;margin-bottom:9px">+ Add caption</button>
      <button class="btn ghost" id="inspImport" style="width:100%">Import image / video</button>
      <div class="section">Canvas</div>
      <div class="field"><label>Background color</label><input type="color" id="inspBg" value="${project.bgColor}"></div>
      <div class="section">Shortcuts</div>
      ${[['Undo / Redo', 'Ctrl+Z / Ctrl+Y'], ['Duplicate layer', 'Ctrl+D'], ['Delete layer', 'Delete'], ['Nudge layer', 'Arrow keys'], ['Save project', 'Ctrl+S'], ['Paste image', 'Ctrl+V'], ['Close popup', 'Esc']].map(([a, b]) => `<div class="shortcut-row"><span>${a}</span><span class="kbd">${b}</span></div>`).join('')}`;
    $('#inspAddText').onclick = () => addTextLayer('classic');
    $('#inspImport').onclick = importMediaDialog;
    $('#inspBg').oninput = e => { project.bgColor = e.target.value; render(); };
    $('#inspBg').onchange = commit;
    return;
  }
  const timing = project.media.kind === 'video' ? `
    <div class="section">Caption timing (video)</div>
    <div class="row">
      <div class="field"><label>Start (s)</label><input type="number" id="tStart" min="0" step="0.1" value="${l.start ?? ''}" placeholder="always"></div>
      <div class="field"><label>End (s)</label><input type="number" id="tEnd" min="0" step="0.1" value="${l.end ?? ''}" placeholder="always"></div>
    </div>
    <div class="row"><button class="btn small" id="tStartHere">Start here</button><button class="btn small" id="tEndHere">End here</button><button class="btn small" id="tClear">Always show</button></div>` : '';
  const common = `
    <div class="field"><label>Opacity</label><input type="range" id="pOpacity" min="10" max="100" value="${(l.opacity ?? 1) * 100}"></div>
    <div class="field"><label>Rotation</label><input type="range" id="pRot" min="-180" max="180" value="${l.rotation || 0}"></div>
    ${timing}
    <div class="row" style="margin-top:14px"><button class="btn small" id="pDup">Duplicate</button><button class="btn small" id="pDel">Delete</button></div>`;
  let body = '';
  if (l.type === 'text') {
    body = `<div class="field"><label>Text</label><textarea id="pText" rows="2">${esc(l.text)}</textarea></div>
      <div class="field"><label>Style preset</label><div class="chip-grid">${Object.entries(C.TEXT_STYLES).map(([id, s]) => `<button class="chip preset-chip ${l.styleName === id ? 'active' : ''}" data-pstyle="${id}" style="font-family:${esc(s.font)}">${s.label}</button>`).join('')}</div></div>
      <div class="field"><label>Font — ${FONTS.length} bundled, works offline</label>
        <input type="text" id="pFontSearch" class="font-search" placeholder="Search fonts…" aria-label="Search fonts">
        <div class="font-list" id="pFontList">${FONTS.map(f => `<button class="font-item ${C.normalizeFont(l.font) === C.fontStack(f.family) ? 'active' : ''}" data-font="${esc(f.family)}" data-search="${esc((f.label + ' ' + f.category).toLowerCase())}"><span class="fname" style="font-family:'${esc(f.family)}'">${esc(f.label)} — 123</span><span class="fmeta">${esc(f.category)}</span></button>`).join('')}</div></div>
      <div class="field"><label>Size</label><input type="range" id="pSize" min="20" max="200" value="${l.fontSize * 1000}"></div>
      <div class="row">
        <div class="field"><label>Text color</label><input type="color" id="pColor" value="${toHex(l.color)}"></div>
        <div class="field"><label>Outline</label><input type="color" id="pStroke" value="${toHex(l.stroke || '#000000')}"></div>
        <div class="field"><label>Pill background</label><input type="color" id="pPill" value="${toHex(l.pill || '#000000')}"></div>
      </div>
      <div class="field"><label>Outline thickness</label><input type="range" id="pStrokeW" min="0" max="30" value="${(l.strokeWidth || 0) * 100}"></div>
      <div class="field"><label>Shadow</label><input type="range" id="pShadow" min="0" max="100" value="${(l.shadow || 0) * 100}"></div>
      <div class="field"><label>Letter spacing</label><input type="range" id="pSpacing" min="0" max="30" value="${(l.letterSpacing || 0) * 1000}"></div>
      <div class="field"><label>Alignment</label><div class="seg" id="pAlign">${['left', 'center', 'right'].map(a => `<button data-align="${a}" class="${l.align === a ? 'active' : ''}">${a[0].toUpperCase() + a.slice(1)}</button>`).join('')}</div></div>
      <label class="check" style="margin:8px 0"><input type="checkbox" id="pUpper" ${l.uppercase ? 'checked' : ''}> UPPERCASE</label>
      <label class="check" style="margin:8px 0"><input type="checkbox" id="pBold" ${l.bold ? 'checked' : ''}> Bold</label>
      <label class="check" style="margin:8px 0"><input type="checkbox" id="pItalic" ${l.italic ? 'checked' : ''}> Italic</label>
      <label class="check" style="margin:8px 0"><input type="checkbox" id="pPillOn" ${l.pill ? 'checked' : ''}> Background pill</label>`;
  } else if (l.type === 'sticker' || l.type === 'shape') {
    body = `<div class="field"><label>Color</label><input type="color" id="pColor" value="${toHex(l.color)}"></div>` +
      (l.type === 'shape' && (l.shape === 'rect' || l.shape === 'circle')
        ? `<label class="check"><input type="checkbox" id="pFilled" ${l.filled ? 'checked' : ''}> Filled</label>` : '');
  } else if (l.type === 'emoji') {
    body = `<p class="panel-sub">Emoji layer — drag the corner handle to resize.</p>`;
  } else {
    body = `<p class="panel-sub">${layerName(l)} — use Draw tools to add more, or delete this stroke.</p>`;
  }
  el.innerHTML = `<h3 class="panel-title">${esc(layerName(l))}</h3><p class="panel-sub">Drag to move · corner handle resizes · pink handle rotates.</p>${body}${common}`;
  const on = (id, ev, fn) => { const n = $(id); if (n) n.addEventListener(ev, fn); };
  on('#pText', 'input', e => { l.text = e.target.value; render(); syncQuickCaptions(); });
  on('#pText', 'change', commit);
  $$('#inspectorContent [data-pstyle]').forEach(b => b.onclick = () => {
    Object.assign(l, JSON.parse(JSON.stringify(C.TEXT_STYLES[b.dataset.pstyle])), { styleName: b.dataset.pstyle });
    commit(); syncAll();
  });
  $$('#pFontList .font-item').forEach(b => b.onclick = async () => {
    l.font = C.fontStack(b.dataset.font); commit();
    $$('#pFontList .font-item').forEach(x => x.classList.toggle('active', x === b));
    await ensureFontsLoaded(); render();
  });
  on('#pFontSearch', 'input', e => {
    const q = e.target.value.trim().toLowerCase();
    $$('#pFontList .font-item').forEach(b => { b.hidden = !!q && !b.dataset.search.includes(q); });
  });
  on('#pSize', 'input', e => { l.fontSize = e.target.value / 1000; render(); }); on('#pSize', 'change', commit);
  on('#pColor', 'input', e => { l.color = e.target.value; render(); }); on('#pColor', 'change', commit);
  on('#pStroke', 'input', e => { l.stroke = e.target.value; if (!l.strokeWidth) l.strokeWidth = 0.1; render(); }); on('#pStroke', 'change', commit);
  on('#pPill', 'input', e => { l.pill = e.target.value; const c = $('#pPillOn'); if (c) c.checked = true; render(); }); on('#pPill', 'change', commit);
  on('#pStrokeW', 'input', e => { l.strokeWidth = e.target.value / 100; render(); }); on('#pStrokeW', 'change', commit);
  on('#pShadow', 'input', e => { l.shadow = e.target.value / 100; render(); }); on('#pShadow', 'change', commit);
  on('#pSpacing', 'input', e => { l.letterSpacing = e.target.value / 1000; render(); }); on('#pSpacing', 'change', commit);
  $$('#pAlign button').forEach(b => b.onclick = () => { l.align = b.dataset.align; commit(); buildInspector(); render(); });
  on('#pUpper', 'change', e => { l.uppercase = e.target.checked; commit(); render(); });
  on('#pBold', 'change', e => { l.bold = e.target.checked; commit(); render(); });
  on('#pItalic', 'change', e => { l.italic = e.target.checked; commit(); render(); });
  on('#pPillOn', 'change', e => { l.pill = e.target.checked ? ($('#pPill')?.value || 'rgba(0,0,0,0.45)') : ''; commit(); render(); });
  on('#pFilled', 'change', e => { l.filled = e.target.checked; commit(); render(); });
  on('#pOpacity', 'input', e => { l.opacity = e.target.value / 100; render(); }); on('#pOpacity', 'change', commit);
  on('#pRot', 'input', e => { l.rotation = +e.target.value; render(); }); on('#pRot', 'change', commit);
  on('#tStart', 'change', e => { l.start = e.target.value === '' ? null : +e.target.value; commit(); updateCaptionMarks(); render(); });
  on('#tEnd', 'change', e => { l.end = e.target.value === '' ? null : +e.target.value; commit(); updateCaptionMarks(); render(); });
  on('#tStartHere', 'click', () => { l.start = +videoEl.currentTime.toFixed(2); commit(); buildInspector(); updateCaptionMarks(); });
  on('#tEndHere', 'click', () => { l.end = +videoEl.currentTime.toFixed(2); commit(); buildInspector(); updateCaptionMarks(); });
  on('#tClear', 'click', () => { l.start = null; l.end = null; commit(); buildInspector(); updateCaptionMarks(); render(); });
  on('#pDup', 'click', () => { const c = C.duplicateLayer(l); project.layers.push(c); selectedId = c.id; commit(); syncAll(); });
  on('#pDel', 'click', () => { project.layers = project.layers.filter(x => x.id !== l.id); selectedId = null; commit(); syncAll(); });
}
function toHex(c) {
  if (!c) return '#000000';
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) return '#' + m.slice(1).map(n => (+n).toString(16).padStart(2, '0')).join('');
  return '#000000';
}

/* ---------------- Layer / template actions ---------------- */
function addLayer(l) { project.layers.push(l); selectedId = l.id; commit(); syncAll(); }
function addTextLayer(preset, text, pos) {
  const l = C.makeTextLayer(text || 'Your caption', preset || 'classic', Object.assign({ y: 0.42 }, pos || {}));
  addLayer(l); return l;
}
function applyTemplate(id) {
  project.media = { kind: 'template', templateId: id, name: '', src: '', w: 0, h: 0 };
  mediaReady = false; videoEl.pause(); videoEl.removeAttribute('src');
  project.layers = templateLayers(id);
  selectedId = null; commit(); syncAll();
  toast(TEMPLATES.find(t => t.id === id).name + ' applied');
}
function syncQuickCaptions() {
  const top = project.layers.find(l => l.role === 'top'), bot = project.layers.find(l => l.role === 'bottom');
  if (document.activeElement !== $('#topCaption')) $('#topCaption').value = top ? top.text : '';
  if (document.activeElement !== $('#bottomCaption')) $('#bottomCaption').value = bot ? bot.text : '';
}
function quickCaption(role, value) {
  let l = project.layers.find(x => x.role === role);
  if (!l) {
    l = C.makeTextLayer(value, 'classic', { y: role === 'top' ? 0.04 : 0.84, role });
    project.layers.push(l);
  } else l.text = value;
  render();
}
$('#topCaption').addEventListener('input', e => quickCaption('top', e.target.value));
$('#bottomCaption').addEventListener('input', e => quickCaption('bottom', e.target.value));
$('#topCaption').addEventListener('change', commit);
$('#bottomCaption').addEventListener('change', commit);

/* ---------------- Aspect ---------------- */
function buildAspect() {
  const opts = [['original', 'Original'], ['1:1', '1:1'], ['4:5', '4:5'], ['9:16', '9:16 Story'], ['16:9', '16:9 Wide'], ['4:3', '4:3']];
  $('#aspectSeg').innerHTML = opts.map(([v, n]) => `<button data-aspect="${v}" class="${project.aspect === v ? 'active' : ''}">${n}</button>`).join('');
  $$('#aspectSeg button').forEach(b => b.onclick = () => { project.aspect = b.dataset.aspect; commit(); buildAspect(); render(); });
}

/* ---------------- Media import ---------------- */
function loadMediaElement() {
  return new Promise(resolve => {
    mediaReady = false;
    if (project.media.kind === 'image' && project.media.src) {
      imgEl.onload = () => { mediaReady = true; project.media.w = imgEl.naturalWidth; project.media.h = imgEl.naturalHeight; resolve(); };
      imgEl.onerror = () => resolve();
      imgEl.src = project.media.src;
    } else if (project.media.kind === 'video' && project.media.src) {
      const done = () => { mediaReady = true; project.media.w = videoEl.videoWidth; project.media.h = videoEl.videoHeight; resolve(); };
      videoEl.onloadedmetadata = () => {
        if (project.video.trimEnd == null) project.video.trimEnd = videoEl.duration;
        videoEl.currentTime = Math.min(project.video.trimStart || 0, Math.max(0, videoEl.duration - 0.05));
        done();
      };
      videoEl.onerror = () => resolve();
      videoEl.src = project.media.src;
      videoEl.muted = project.video.muted; videoEl.volume = project.video.volume; videoEl.playbackRate = project.video.speed;
    } else resolve();
  });
}
async function importDataUrl(dataUrl, name, mime) {
  const isVideo = (mime || '').startsWith('video') || /^data:video/.test(dataUrl);
  project.media = { kind: isVideo ? 'video' : 'image', templateId: project.media.templateId || 'top-bottom', name: name || (isVideo ? 'Video' : 'Image'), src: dataUrl, w: 0, h: 0 };
  project.video = { trimStart: 0, trimEnd: null, speed: 1, muted: false, volume: 1, loop: true };
  await loadMediaElement();
  if (project.aspect === 'original' || isVideo) project.aspect = 'original';
  commit(); syncAll();
  toast((isVideo ? 'Video' : 'Image') + ' imported — add captions!');
}
async function importMediaDialog() {
  if (window.captionora) {
    const r = await window.captionora.openMedia();
    if (!r.canceled) importDataUrl(r.dataUrl, r.name, r.mime);
  } else $('#fileInput').click();
}
$('#fileInput').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  const rd = new FileReader(); rd.onload = () => importDataUrl(rd.result, f.name, f.type); rd.readAsDataURL(f);
  e.target.value = '';
});
['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); $('#dropHint').hidden = false; }));
['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop' || !e.relatedTarget) $('#dropHint').hidden = true; }));
document.addEventListener('drop', e => {
  const f = e.dataTransfer.files[0]; if (!f) return;
  const rd = new FileReader(); rd.onload = () => importDataUrl(rd.result, f.name, f.type); rd.readAsDataURL(f);
});
document.addEventListener('paste', e => {
  const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (!item) return;
  const f = item.getAsFile(); const rd = new FileReader();
  rd.onload = () => importDataUrl(rd.result, 'Pasted image', f.type); rd.readAsDataURL(f);
});

/* ---------------- Canvas interaction ---------------- */
function canvasPoint(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, px: (e.clientX - r.left) / r.width * canvas.width, py: (e.clientY - r.top) / r.height * canvas.height };
}
function hitLayer(p) {
  const { width: W, height: H } = size();
  for (let i = project.layers.length - 1; i >= 0; i--) {
    const l = project.layers[i];
    if (l.visible === false || l.type === 'draw' || l.type === 'blur') continue;
    const cx = (l.x + l.w / 2) * W, cy = (l.y + l.h / 2) * H;
    const a = -(l.rotation || 0) * Math.PI / 180;
    const dx = p.px - cx, dy = p.py - cy;
    const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(lx) <= l.w * W / 2 && Math.abs(ly) <= l.h * H / 2) return l;
  }
  return null;
}
let drag = null;
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  const p = canvasPoint(e);
  if (activePanel === 'draw' && brush.mode !== 'off') {
    const l = brush.mode === 'blur'
      ? { id: C.uid('blur'), type: 'blur', size: brush.size, points: [[p.x, p.y]], visible: true, locked: false, opacity: 1, start: null, end: null, x: 0, y: 0, w: 1, h: 1, rotation: 0 }
      : { id: C.uid('draw'), type: 'draw', eraser: brush.mode === 'eraser', color: brush.color, size: brush.size, points: [[p.x, p.y]], visible: true, locked: false, opacity: 1, start: null, end: null, x: 0, y: 0, w: 1, h: 1, rotation: 0 };
    project.layers.push(l); drag = { mode: 'brush', layer: l }; render(); return;
  }
  const sel = selected();
  if (sel && sel._handles && !sel.locked) {
    const near = h => Math.hypot(p.px - h[0], p.py - h[1]) < Math.max(26, canvas.width * 0.035);
    if (near(sel._handles.resize)) { drag = { mode: 'resize', layer: sel, start: p, orig: { ...sel } }; return; }
    if (near(sel._handles.rotate)) { drag = { mode: 'rotate', layer: sel }; return; }
  }
  const hit = hitLayer(p);
  selectedId = hit ? hit.id : null;
  if (hit && !hit.locked) drag = { mode: 'move', layer: hit, dx: p.x - hit.x, dy: p.y - hit.y, moved: false };
  buildInspector(); if (activePanel === 'layers') buildPanel();
  render();
});
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = canvasPoint(e), l = drag.layer;
  if (drag.mode === 'brush') { l.points.push([clamp(p.x, 0, 1), clamp(p.y, 0, 1)]); render(); return; }
  if (drag.mode === 'move') {
    l.x = clamp(p.x - drag.dx, -l.w / 2, 1 - l.w / 2); l.y = clamp(p.y - drag.dy, -l.h / 2, 1 - l.h / 2); drag.moved = true;
  } else if (drag.mode === 'resize') {
    const o = drag.orig;
    l.w = clamp(o.w + (p.x - drag.start.x), 0.04, 1.4);
    l.h = clamp(o.h + (p.y - drag.start.y), 0.02, 1.4);
    if (l.type === 'text') l.fontSize = clamp(o.fontSize * (l.w / o.w), 0.015, 0.3);
    drag.moved = true;
  } else if (drag.mode === 'rotate') {
    const { width: W, height: H } = size();
    const cx = (l.x + l.w / 2) * W, cy = (l.y + l.h / 2) * H;
    l.rotation = Math.round(Math.atan2(p.py - cy, p.px - cx) * 180 / Math.PI + 90);
    drag.moved = true;
  }
  render();
});
canvas.addEventListener('pointerup', () => {
  if (drag && (drag.mode === 'brush' || drag.moved)) { commit(); buildInspector(); if (activePanel === 'layers') buildPanel(); }
  drag = null;
});
canvas.addEventListener('dblclick', e => {
  const hit = hitLayer(canvasPoint(e));
  if (!hit || hit.type !== 'text') return;
  selectedId = hit.id;
  const ta = $('#inlineEdit'), r = canvas.getBoundingClientRect(), holder = $('#canvasHolder').getBoundingClientRect();
  ta.hidden = false; ta.value = hit.text; ta.style.fontFamily = hit.font;
  ta.style.left = (r.left - holder.left + hit.x * r.width) + 'px';
  ta.style.top = (r.top - holder.top + hit.y * r.height) + 'px';
  ta.style.width = Math.max(140, hit.w * r.width) + 'px';
  ta.style.height = Math.max(52, hit.h * r.height) + 'px';
  ta.focus(); ta.select();
  const done = () => { hit.text = ta.value; ta.hidden = true; commit(); syncAll(); };
  ta.onblur = done;
  ta.onkeydown = ev => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); ta.blur(); } if (ev.key === 'Escape') { ta.value = hit.text; ta.blur(); } ev.stopPropagation(); };
});

/* ---------------- Keyboard ---------------- */
document.addEventListener('keydown', e => {
  const tag = document.activeElement?.tagName;
  if (e.key === 'Escape') { if (!$('#overlay').hidden) closePopup(); return; }
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
  else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); }
  else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveToLibrary(); }
  else if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault(); const l = selected();
    if (l) { const c = C.duplicateLayer(l); project.layers.push(c); selectedId = c.id; commit(); syncAll(); }
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
    project.layers = project.layers.filter(l => l.id !== selectedId); selectedId = null; commit(); syncAll();
  } else if (e.key.startsWith('Arrow') && selected()) {
    e.preventDefault(); const l = selected(), step = e.shiftKey ? 0.02 : 0.004;
    if (e.key === 'ArrowLeft') l.x -= step; if (e.key === 'ArrowRight') l.x += step;
    if (e.key === 'ArrowUp') l.y -= step; if (e.key === 'ArrowDown') l.y += step;
    render(); clearTimeout(window._nudgeT); window._nudgeT = setTimeout(commit, 500);
  } else if (e.key === ' ' && project.media.kind === 'video') { e.preventDefault(); togglePlay(); }
});
function doUndo() { if (history.canUndo()) { restore(history.undo()); refreshUndo(); } }
function doRedo() { if (history.canRedo()) { restore(history.redo()); refreshUndo(); } }
$('#undoBtn').onclick = doUndo;
$('#redoBtn').onclick = doRedo;
$('#projectName').addEventListener('input', e => { project.name = e.target.value; });
$('#projectName').addEventListener('change', commit);

/* ---------------- Video controls ---------------- */
function isVideo() { return project.media.kind === 'video'; }
function syncVideoBar() {
  $('#videoBar').hidden = !isVideo(); $('#trimBar').hidden = !isVideo();
  if (!isVideo()) return;
  $('#speedSel').value = String(project.video.speed);
  $('#muteBtn').textContent = project.video.muted ? 'Unmute' : 'Mute';
  $('#volumeRange').value = project.video.volume * 100;
  $('#loopCheck').checked = project.video.loop !== false;
  $('#trimStart').value = project.video.trimStart || 0;
  $('#trimEnd').value = project.video.trimEnd ?? (videoEl.duration || 0);
  updatePlayBtn(); updateTimeline(); updateCaptionMarks();
}
function updatePlayBtn() {
  $('#playBtn').innerHTML = videoEl.paused
    ? '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M7 4l13 8-13 8z" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 24 24" width="20" height="20"><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/></svg>';
}
function togglePlay() {
  if (videoEl.paused) {
    if (videoEl.currentTime >= (project.video.trimEnd ?? videoEl.duration) - 0.05) videoEl.currentTime = project.video.trimStart || 0;
    videoEl.play();
  } else videoEl.pause();
}
$('#playBtn').onclick = togglePlay;
videoEl.addEventListener('play', () => { updatePlayBtn(); requestAnimationFrame(videoLoop); });
videoEl.addEventListener('pause', () => { updatePlayBtn(); render(); });
videoEl.addEventListener('seeked', () => { render(); updateTimeline(); });
function videoLoop() {
  if (!isVideo()) return;
  const end = project.video.trimEnd ?? videoEl.duration;
  if (!videoEl.paused && videoEl.currentTime >= end) {
    if (project.video.loop !== false) videoEl.currentTime = project.video.trimStart || 0;
    else { videoEl.pause(); videoEl.currentTime = end; }
  }
  render(); updateTimeline();
  if (!videoEl.paused) requestAnimationFrame(videoLoop);
}
function updateTimeline() {
  if (!isVideo() || !videoEl.duration) return;
  const d = videoEl.duration;
  $('#timeLabel').textContent = `${videoEl.currentTime.toFixed(1)} / ${d.toFixed(1)}s`;
  $('#playhead').style.left = (videoEl.currentTime / d * 100) + '%';
  const tr = $('#trimRegion');
  tr.style.left = ((project.video.trimStart || 0) / d * 100) + '%';
  tr.style.width = (((project.video.trimEnd ?? d) - (project.video.trimStart || 0)) / d * 100) + '%';
}
function updateCaptionMarks() {
  const host = $('#captionMarks'); if (!host) return;
  if (!isVideo() || !videoEl.duration) { host.innerHTML = ''; return; }
  const d = videoEl.duration;
  host.innerHTML = project.layers.filter(l => l.start != null).map(l =>
    `<i style="left:${l.start / d * 100}%;width:${Math.max(1.5, ((l.end ?? d) - l.start) / d * 100)}%" title="${esc(layerName(l))}"></i>`).join('');
}
$('#timeline').addEventListener('pointerdown', e => {
  const r = e.currentTarget.getBoundingClientRect();
  videoEl.currentTime = clamp((e.clientX - r.left) / r.width, 0, 1) * (videoEl.duration || 0);
});
$('#speedSel').onchange = e => { project.video.speed = +e.target.value; videoEl.playbackRate = project.video.speed; commit(); };
$('#muteBtn').onclick = () => { project.video.muted = !project.video.muted; videoEl.muted = project.video.muted; commit(); syncVideoBar(); };
$('#volumeRange').oninput = e => { project.video.volume = e.target.value / 100; videoEl.volume = project.video.volume; if (project.video.volume > 0) { project.video.muted = false; videoEl.muted = false; } };
$('#volumeRange').onchange = commit;
$('#loopCheck').onchange = e => { project.video.loop = e.target.checked; commit(); };
function applyTrim() {
  const t = C.clampTrim(+$('#trimStart').value, +$('#trimEnd').value, videoEl.duration || 0);
  project.video.trimStart = t.start; project.video.trimEnd = t.end;
  $('#trimStart').value = t.start; $('#trimEnd').value = t.end;
  commit(); updateTimeline();
}
$('#trimStart').onchange = applyTrim; $('#trimEnd').onchange = applyTrim;
$('#setTrimStart').onclick = () => { $('#trimStart').value = videoEl.currentTime.toFixed(2); applyTrim(); };
$('#setTrimEnd').onclick = () => { $('#trimEnd').value = videoEl.currentTime.toFixed(2); applyTrim(); };

/* ---------------- Export ---------------- */
function renderExportCanvas(scale) {
  const base = size(), out = C.exportSize(base, scale || 1);
  const cv = document.createElement('canvas'); cv.width = out.width; cv.height = out.height;
  drawScene(cv.getContext('2d'), out.width, out.height, currentTime());
  return cv;
}
function blobToBase64(blob) {
  return new Promise(res => { const r = new FileReader(); r.onload = () => { const u = String(r.result); res(u.slice(u.indexOf(';base64,') + 8)); }; r.readAsDataURL(blob); });
}
async function saveBlob(blob, name, filters) {
  if (window.captionora) {
    const r = await window.captionora.saveFile(name, filters, await blobToBase64(blob));
    if (!r.canceled) toast('Saved ' + name);
    return r;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return { canceled: false };
}
async function exportImage(format, scale) {
  await ensureFontsLoaded();
  const cv = renderExportCanvas(scale);
  const mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[format];
  return new Promise(res => cv.toBlob(async blob => {
    if (!blob) { toast('Export failed in this runtime.'); return res(null); }
    await saveBlob(blob, `${safeName()}.${format}`, [{ name: format.toUpperCase(), extensions: [format] }]);
    res(blob);
  }, mime, 0.92));
}
function safeName() { return (project.name || 'captionora').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'captionora'; }
async function copyImage() {
  await ensureFontsLoaded();
  const dataUrl = renderExportCanvas(1).toDataURL('image/png');
  if (window.captionora && await window.captionora.copyImage(dataUrl)) return toast('Image copied — paste it anywhere');
  try {
    const blob = await (await fetch(dataUrl)).blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Image copied — paste it anywhere');
  } catch (e) { toast('Copy is not available here. Use Export instead.'); }
}
function pickVideoMime() {
  // WebM first: some runtimes claim MP4 but mux VP9-in-MP4 with broken
  // timestamps (verified in proof run). MP4 only as a later fallback.
  const candidates = [
    ['video/webm;codecs=vp9,opus', 'webm'], ['video/webm;codecs=vp8,opus', 'webm'], ['video/webm', 'webm'],
    ['video/mp4;codecs="avc1.640028,mp4a.40.2"', 'mp4'], ['video/mp4', 'mp4'],
  ];
  for (const [mime, ext] of candidates) if (window.MediaRecorder && MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  return null;
}
async function exportVideo(onProgress) {
  await ensureFontsLoaded();
  const picked = pickVideoMime();
  if (!picked) throw new Error('Video recording is not supported in this runtime.');
  const base = size();
  const capW = Math.min(base.width, 1280), scaleF = capW / base.width;
  const cv = document.createElement('canvas');
  cv.width = Math.round(base.width * scaleF / 2) * 2; cv.height = Math.round(base.height * scaleF / 2) * 2;
  const c2 = cv.getContext('2d');
  const stream = cv.captureStream(30);
  let audioIncluded = false;
  try {
    const vs = videoEl.captureStream ? videoEl.captureStream() : null;
    const audio = vs && vs.getAudioTracks()[0];
    if (audio && !project.video.muted) { stream.addTrack(audio); audioIncluded = true; }
  } catch (e) { /* audio capture unavailable: export stays silent, reported to user */ }
  const rec = new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const done = new Promise(res => rec.onstop = res);
  const t = C.clampTrim(project.video.trimStart, project.video.trimEnd, videoEl.duration);
  exportCancel = false;
  videoEl.pause(); videoEl.currentTime = t.start;
  await new Promise(res => { const h = () => { videoEl.removeEventListener('seeked', h); res(); }; videoEl.addEventListener('seeked', h); setTimeout(res, 600); });
  drawScene(c2, cv.width, cv.height, videoEl.currentTime);
  rec.start(200);
  await videoEl.play();
  await new Promise(res => {
    const tick = () => {
      drawScene(c2, cv.width, cv.height, videoEl.currentTime);
      onProgress && onProgress(clamp((videoEl.currentTime - t.start) / Math.max(0.1, t.end - t.start), 0, 1));
      if (exportCancel || videoEl.currentTime >= t.end || videoEl.ended) { clearInterval(timer); res(); }
    };
    const timer = setInterval(tick, 33);
    tick();
  });
  videoEl.pause();
  if (rec.state !== 'inactive') rec.stop();
  await done;
  if (exportCancel) throw new Error('cancelled');
  return { blob: new Blob(chunks, { type: picked.mime }), ext: picked.ext, audioIncluded };
}
async function exportGif(onProgress) {
  await ensureFontsLoaded();
  const t = C.clampTrim(project.video.trimStart, project.video.trimEnd, videoEl.duration);
  const dur = Math.min(t.end - t.start, 6);
  const fps = 10, frames = Math.max(2, Math.round(dur * fps));
  const base = size(), w = Math.min(480, base.width), h = Math.round(base.height * w / base.width / 2) * 2;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c2 = cv.getContext('2d', { willReadFrequently: true });
  const out = [];
  exportCancel = false; videoEl.pause();
  for (let i = 0; i < frames; i++) {
    if (exportCancel) throw new Error('cancelled');
    const time = t.start + i / fps;
    videoEl.currentTime = time;
    await new Promise(res => { const hd = () => { videoEl.removeEventListener('seeked', hd); res(); }; videoEl.addEventListener('seeked', hd); setTimeout(res, 400); });
    drawScene(c2, w, h, time);
    out.push({ width: w, height: h, data: c2.getImageData(0, 0, w, h).data });
    onProgress && onProgress((i + 1) / frames);
  }
  const bytes = C.encodeGif(out, Math.round(100 / fps));
  return new Blob([bytes], { type: 'image/gif' });
}

/* ---------------- Popups ---------------- */
function openPopup(title, html) {
  $('#popupTitle').textContent = title;
  $('#popupBody').innerHTML = html;
  const ov = $('#overlay'); ov.hidden = false; ov.classList.remove('closing');
}
function closePopup() {
  const ov = $('#overlay');
  ov.classList.add('closing');
  setTimeout(() => { ov.hidden = true; ov.classList.remove('closing'); }, settings.reduceMotion ? 0 : 190);
}
$('#popupClose').addEventListener('click', closePopup);
$('#overlay').addEventListener('pointerdown', e => { if (e.target === $('#overlay')) closePopup(); });

function openExport() {
  const picked = pickVideoMime();
  const videoCards = isVideo() ? `
    <button class="export-card" id="expVideo"><b>Video (${picked ? picked.ext.toUpperCase() : 'unavailable'})</b><span>Captions burned in, trim + speed applied.${picked && picked.ext === 'webm' ? ' This runtime records WebM (MP4 not supported here).' : ''} Original audio included where the platform allows capture.</span></button>
    <button class="export-card" id="expGif"><b>GIF</b><span>Short clip, up to 6 seconds, 480px wide.</span></button>` : '';
  openPopup('Export', `
    <div class="row" style="margin-bottom:6px"><span class="muted">Image size</span>
      <div class="seg fixed" id="expScale"><button data-scale="1" class="active">1×</button><button data-scale="2">2×</button></div></div>
    <div class="export-grid">
      <button class="export-card" data-img="png"><b>PNG</b><span>Best quality, transparent-safe.</span></button>
      <button class="export-card" data-img="jpg"><b>JPG</b><span>Smaller file for sharing.</span></button>
      <button class="export-card" data-img="webp"><b>WebP</b><span>Modern, small and sharp.</span></button>
      <button class="export-card" id="expCopy"><b>Copy image</b><span>Straight to your clipboard.</span></button>
      ${videoCards}
    </div>
    <div id="expProgress" hidden>
      <div class="progress"><i id="expBar"></i></div>
      <div class="row" style="margin-top:12px"><span class="muted" id="expLabel">Exporting…</span>
      <button class="btn small fixed" id="expCancel">Cancel</button></div>
    </div>`);
  let scale = 1;
  $$('#expScale button').forEach(b => b.onclick = () => { scale = +b.dataset.scale; $$('#expScale button').forEach(x => x.classList.toggle('active', x === b)); });
  $$('#popupBody [data-img]').forEach(b => b.onclick = async () => { await exportImage(b.dataset.img, scale); });
  $('#expCopy').onclick = async () => { await copyImage(); closePopup(); };
  const runProgress = async (label, fn) => {
    $('#expProgress').hidden = false; $('#expLabel').textContent = label;
    $('#expCancel').onclick = () => { exportCancel = true; };
    try { await fn(p => { $('#expBar').style.width = (p * 100) + '%'; }); }
    catch (e) { if (e.message !== 'cancelled') toast(e.message); else toast('Export cancelled'); }
    $('#expProgress').hidden = true; $('#expBar').style.width = '0';
  };
  const vBtn = $('#expVideo');
  if (vBtn) vBtn.onclick = () => runProgress('Recording video in real time…', async prog => {
    const r = await exportVideo(prog);
    await saveBlob(r.blob, `${safeName()}.${r.ext}`, [{ name: 'Video', extensions: [r.ext] }]);
    if (!r.audioIncluded && !project.video.muted) toast('Video saved (silent — audio capture not available on this platform)');
    closePopup();
  });
  const gBtn = $('#expGif');
  if (gBtn) gBtn.onclick = () => runProgress('Making GIF…', async prog => {
    const blob = await exportGif(prog);
    await saveBlob(blob, `${safeName()}.gif`, [{ name: 'GIF', extensions: ['gif'] }]);
    closePopup();
  });
}
$('#exportBtn').onclick = openExport;

/* ---------------- Project library ---------------- */
function library() { try { return JSON.parse(localStorage.getItem('captionora-projects') || '[]'); } catch (e) { return []; } }
function saveLibrary(list) { try { localStorage.setItem('captionora-projects', JSON.stringify(list)); return true; } catch (e) { return false; } }
function thumbnail() {
  const cv = document.createElement('canvas'); cv.width = 180; cv.height = 180;
  const { width, height } = size();
  drawScene(cv.getContext('2d'), width, height, currentTime());
  const out = document.createElement('canvas'); out.width = 180; out.height = 180;
  out.getContext('2d').drawImage(cv, 0, 0, 180, 180);
  return out.toDataURL('image/jpeg', 0.75);
}
async function saveToLibrary() {
  await ensureFontsLoaded();
  project.updated = Date.now();
  const list = library().filter(p => p.id !== project.id);
  list.unshift({ id: project.id, name: project.name, updated: project.updated, thumb: thumbnail(), data: snapshot() });
  if (saveLibrary(list.slice(0, 40))) toast('Project saved');
  else toast('Library is full — save the project as a file instead (Projects)');
}
$('#saveBtn').onclick = saveToLibrary;
function openProjects() {
  const list = library();
  openPopup('Projects', `
    <div class="row" style="margin-bottom:14px">
      <button class="btn primary" id="newProject">New meme</button>
      <button class="btn ghost" id="openProjectFile">Open project file…</button>
      <button class="btn ghost" id="saveProjectFile">Save as file…</button>
    </div>
    ${list.length ? list.map(p => `
      <div class="project-card" data-proj="${p.id}">
        <img src="${p.thumb || ''}" alt="">
        <div class="meta"><b>${esc(p.name)}</b><span class="muted">${new Date(p.updated).toLocaleString()}</span></div>
        <button class="btn small" data-act="open">Open</button>
        <button class="btn small" data-act="dup">Duplicate</button>
        <button class="close-btn small" data-act="del" title="Delete project" aria-label="Delete project"><svg viewBox="0 0 14 14"><path d="M2.5 2.5l9 9M11.5 2.5l-9 9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
      </div>`).join('') : '<p class="muted">No saved projects yet. Hit Save and your memes will live here.</p>'}`);
  $('#newProject').onclick = () => { project = blankProject(); project.layers = templateLayers('top-bottom'); selectedId = null; mediaReady = false; commit(); syncAll(); closePopup(); };
  $('#saveProjectFile').onclick = async () => {
    const blob = new Blob([snapshot()], { type: 'application/json' });
    await saveBlob(blob, safeName() + '.captionora.json', [{ name: 'Captionora project', extensions: ['json'] }]);
  };
  $('#openProjectFile').onclick = async () => {
    if (!window.captionora) return toast('Project files need the desktop app.');
    const r = await window.captionora.openProject();
    if (r.canceled) return;
    try { restore(r.text); commit(); closePopup(); toast('Project opened'); }
    catch (e) { toast(e.message); }
  };
  $$('#popupBody .project-card').forEach(card => {
    card.addEventListener('click', e => {
      const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
      const list2 = library(), item = list2.find(p => p.id === card.dataset.proj); if (!item) return;
      if (act === 'open') { restore(item.data); commit(); closePopup(); }
      if (act === 'dup') {
        const copy = JSON.parse(JSON.stringify(item)); copy.id = C.uid('proj'); copy.name += ' copy'; copy.updated = Date.now();
        const data = C.parseProject(copy.data); data.id = copy.id; data.name = copy.name; copy.data = C.serializeProject(data);
        list2.unshift(copy); saveLibrary(list2); openProjects();
      }
      if (act === 'del') { saveLibrary(list2.filter(p => p.id !== item.id)); openProjects(); }
    });
  });
}
$('#projectsBtn').onclick = openProjects;

/* ---------------- Settings + updates ---------------- */
const STYLES = [
  ['aurora', 'Aurora', 'linear-gradient(135deg,#8b5cf6,#ec4899,#f59e0b)', true],
  ['coral', 'Coral Pop', 'linear-gradient(135deg,#f43f5e,#fb923c,#facc15)', false],
  ['ocean', 'Ocean', 'linear-gradient(135deg,#0ea5e9,#22d3ee,#34d399)', false],
  ['violet', 'Violet Haze', 'linear-gradient(135deg,#7c3aed,#6366f1,#d946ef)', false],
  ['candy', 'Candy', 'linear-gradient(135deg,#ec4899,#a78bfa,#38bdf8)', true],
  ['mono', 'Mono', 'linear-gradient(135deg,#64748b,#94a3b8,#cbd5e1)', false],
];
async function openSettings() {
  const info = window.captionora ? await window.captionora.info() : { version: '1.0.0', platform: 'web', portable: false };
  openPopup('Settings', `
    <div class="section" style="margin-top:0">Appearance</div>
    <div class="seg" id="appearanceSeg" style="width:fit-content">
      ${[['dark', 'Dark'], ['light', 'Light'], ['device', 'Device']].map(([v, n]) => `<button data-ap="${v}" class="${settings.appearance === v ? 'active' : ''}">${n}</button>`).join('')}
    </div>
    <div class="section">App font · whole app</div>
    <div class="style-list" id="uiFontList">
      ${C.BUNDLED_FONTS.filter(f => f.ui).map(f => `<button class="style-item ui-font-item ${settings.uiFont === f.family ? 'active' : ''}" data-uifont="${esc(f.family)}"><span class="fname" style="font-family:'${esc(f.family)}'">${esc(f.label)} — Captionora 123</span>${settings.uiFont === f.family ? '<span class="new-tag">IN USE</span>' : ''}</button>`).join('')}
    </div>
    <div class="section">Style · optional</div>
    <div class="style-list">
      ${STYLES.map(([id, name, bg, isNew]) => `<button class="style-item ${settings.style === id ? 'active' : ''}" data-stylepick="${id}"><span class="swatch" style="background:${bg}"></span>${name}${isNew ? '<span class="new-tag">NEW</span>' : ''}</button>`).join('')}
    </div>
    <div class="setting-row"><div><div class="t">Autosave draft</div><div class="d">Reopen Captionora right where you left off.</div></div>
      <label class="toggle"><input type="checkbox" id="setAutosave" ${settings.autosave ? 'checked' : ''}><span class="track"></span></label></div>
    <div class="setting-row"><div><div class="t">Reduce motion</div><div class="d">Calm animations down.</div></div>
      <label class="toggle"><input type="checkbox" id="setMotion" ${settings.reduceMotion ? 'checked' : ''}><span class="track"></span></label></div>
    <div class="setting-row"><div><div class="t">Check for updates automatically</div><div class="d">Off by default. Manual check below always works.</div></div>
      <label class="toggle"><input type="checkbox" id="setAutoUpdate" ${settings.autoUpdate ? 'checked' : ''}><span class="track"></span></label></div>
    <div class="section">Updates</div>
    <p class="muted" style="margin-bottom:10px">Captionora v${info.version}${info.portable ? ' (portable)' : ''} · free &amp; open source (MIT). App + meme fonts are bundled open-license fonts (Nunito app font by default; SIL OFL 1.1, Luckiest Guy + Permanent Marker Apache 2.0 — full credits in the README). They work offline and look the same on every PC. Nothing tracked.</p>
    <div class="row"><button class="btn primary fixed" id="checkUpdate">Check for updates</button><span class="muted" id="updateStatus"></span></div>
    <div id="updateBox" style="margin-top:12px"></div>`);
  $$('#appearanceSeg button').forEach(b => b.onclick = () => { settings.appearance = b.dataset.ap; applySettings(); openSettings(); render(); });
  $$('#popupBody [data-stylepick]').forEach(b => b.onclick = () => { settings.style = b.dataset.stylepick; applySettings(); openSettings(); });
  $$('#popupBody [data-uifont]').forEach(b => b.onclick = async () => { settings.uiFont = b.dataset.uifont; applySettings(); await ensureFontsLoaded(); openSettings(); render(); toast('App font: ' + settings.uiFont); });
  $('#setAutosave').onchange = e => { settings.autosave = e.target.checked; applySettings(); };
  $('#setMotion').onchange = e => { settings.reduceMotion = e.target.checked; applySettings(); };
  $('#setAutoUpdate').onchange = e => { settings.autoUpdate = e.target.checked; applySettings(); };
  $('#checkUpdate').onclick = () => runUpdateCheck(info);
}
async function runUpdateCheck(info) {
  const status = $('#updateStatus'), box = $('#updateBox');
  if (!window.captionora) { status.textContent = 'Update check needs the desktop app.'; return; }
  status.textContent = 'Checking GitHub…'; box.innerHTML = '';
  const r = await window.captionora.checkUpdate();
  if (r.state === 'offline' || r.state === 'none') { status.textContent = r.message; return; }
  if (r.state === 'uptodate') { status.textContent = `You are up to date (v${r.current}).`; return; }
  status.textContent = `v${r.latest} is available (you have v${r.current}).`;
  box.innerHTML = `
    ${r.notes ? `<div class="field"><label>What's new</label><textarea rows="5" readonly>${esc(r.notes)}</textarea></div>` : ''}
    <div class="progress" id="updProgress" hidden><i id="updBar"></i></div>
    <div class="row" style="margin-top:12px">
      ${r.canSilentInstall ? '<button class="btn primary fixed" id="updInstall">Download &amp; install silently</button>' : ''}
      <button class="btn ghost fixed" id="updOpen">Open release page</button>
      <span class="muted">${r.canSilentInstall ? 'Captionora closes, installs quietly, and reopens itself.' : (r.portable ? 'Portable build: download the new portable exe from the release page.' : 'Silent install is for the Windows Setup build; use the release page here.')}</span>
    </div>`;
  $('#updOpen').onclick = () => window.captionora.openRelease(r.releaseUrl);
  const inst = $('#updInstall');
  if (inst) inst.onclick = async () => {
    inst.disabled = true; $('#updProgress').hidden = false;
    window.captionora.onUpdateProgress(p => { const bar = $('#updBar'); if (bar) bar.style.width = (p * 100) + '%'; });
    const res = await window.captionora.installUpdate(r.asset);
    toast(res.message);
    if (!res.ok) { inst.disabled = false; $('#updProgress').hidden = true; }
  };
}
$('#settingsBtn').onclick = openSettings;

/* ---------------- Window controls ---------------- */
if (window.captionora) {
  $('#winMin').onclick = () => window.captionora.minimize();
  $('#winMax').onclick = () => window.captionora.toggleMaximize();
  $('#winClose').onclick = () => window.captionora.close();
  window.captionora.onMaximized(max => {
    $('#winMax').title = max ? 'Restore' : 'Maximize';
    $('#winMax').innerHTML = max
      ? '<svg viewBox="0 0 12 12"><rect x="3" y="3" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M9 3V2.2A1.2 1.2 0 0 0 7.8 1H2.2A1.2 1.2 0 0 0 1 2.2v5.6A1.2 1.2 0 0 0 2.2 9H3" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>'
      : '<svg viewBox="0 0 12 12"><rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
  });
}

/* ---------------- Sync + init ---------------- */
function syncAll() {
  $('#projectName').value = project.name || 'Untitled meme';
  buildRail(); buildPanel(); buildInspector(); buildAspect(); syncVideoBar(); syncQuickCaptions(); render();
}
async function init() {
  applySettings();
  const draft = settings.autosave && localStorage.getItem('captionora-draft');
  if (draft) {
    try { project = C.parseProject(draft); } catch (e) { project = blankProject(); project.layers = templateLayers('top-bottom'); }
  } else { project = blankProject(); project.layers = templateLayers('top-bottom'); }
  await Promise.all([loadMediaElement(), ensureFontsLoaded()]);
  history.push(snapshot()); refreshUndo();
  syncAll();
  if (settings.autoUpdate && window.captionora) {
    const r = await window.captionora.checkUpdate().catch(() => null);
    if (r && r.state === 'available') toast(`Captionora v${r.latest} is available — Settings → Check for updates`);
  }
}
init();

/* Test/automation hooks (used by scripts/capture.js proof runs) */
window.__captionora = {
  get project() { return project; },
  errors: window.__errors,
  async seedHero() {
    localStorage.removeItem('captionora-draft');
    project = blankProject(); project.name = 'Works first try';
    project.layers = templateLayers('top-bottom');
    const s = STICKERS.find(x => x.id === 'badge-wow');
    project.layers.push({ id: C.uid('sticker'), type: 'sticker', sticker: s.id, label: s.label, color: s.color, name: s.name, x: 0.76, y: 0.3, w: 0.19, h: 0.19, rotation: 12, visible: true, locked: false, opacity: 1, start: null, end: null });
    selectedId = null; mediaReady = false; commit(); syncAll();
  },
  setAppearance(a) { settings.appearance = a; applySettings(); render(); },
  openPanel(p) { activePanel = p; buildRail(); buildPanel(); },
  openSettings, openExport, closePopup,
  selectFirstText() { const t = project.layers.find(l => l.type === 'text'); selectedId = t && t.id; buildInspector(); render(); },
  async importDataUrl(dataUrl, name, mime) { await importDataUrl(dataUrl, name, mime); },
  setCaptions(top, bottom) { quickCaption('top', top); quickCaption('bottom', bottom); commit(); syncAll(); },
  addTimedCaption(text, start, end) {
    const l = C.makeTextLayer(text, 'pop', { y: 0.64, start, end });
    project.layers.push(l); selectedId = l.id; commit(); syncAll(); return l.id;
  },
  async exportPngDataUrl() { await ensureFontsLoaded(); return renderExportCanvas(1).toDataURL('image/png'); },
  fontProof,
  async setUiFont(family) { settings.uiFont = family; applySettings(); await ensureFontsLoaded(); syncAll(); return settings.uiFont; },
  uiFontState() {
    const pick = sel => { const el = document.querySelector(sel); return el ? getComputedStyle(el).fontFamily : null; };
    return { setting: settings.uiFont, body: pick('body'), brand: pick('.brand-text strong'),
      rail: pick('.rail-btn'), panelTitle: pick('.panel-title'), tplCard: pick('.tpl-card span'),
      primaryBtn: pick('#exportBtn'), projectName: pick('#projectName'), quickCaption: pick('#topCaption'),
      popup: pick('#popup'), popupTitle: pick('#popupTitle'), toast: pick('#toast'),
      layerName: pick('.layer-row .name'), inspector: pick('#inspectorContent') };
  },
  showToast(msg) { toast(msg || 'Saved — new app font everywhere'); },
  openTextPanel() { activePanel = 'text'; buildRail(); buildPanel(); },
  deselect() { selectedId = null; buildInspector(); render(); document.querySelector('#inspector').scrollTop = 0; document.querySelector('#panel').scrollTop = 0; },
  openLibrary: openProjects,
  async exportVideoBase64() {
    const r = await exportVideo(null);
    return { base64: await blobToBase64(r.blob), ext: r.ext, audioIncluded: r.audioIncluded, size: r.blob.size };
  },
  async exportGifBase64() {
    const blob = await exportGif(null);
    return { base64: await blobToBase64(blob), size: blob.size };
  },
  seek(t) { videoEl.currentTime = t; },
  setTrim(a, b) { project.video.trimStart = a; project.video.trimEnd = b; syncVideoBar(); },
  layerCount() { return project.layers.length; },
};
