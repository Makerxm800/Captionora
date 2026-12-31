'use strict';
/* Captionora core: pure logic shared by renderer + tests. No DOM here. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CaptionoraCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const ASPECTS = {
    original: null, '1:1': [1, 1], '4:5': [4, 5], '9:16': [9, 16], '16:9': [16, 9], '4:3': [4, 3],
  };
  function canvasSize(aspect, mediaW, mediaH, base) {
    base = base || 1080;
    let r = ASPECTS[aspect];
    if (!r) { // original
      if (mediaW && mediaH) {
        const s = base / Math.max(mediaW, mediaH);
        return { width: Math.max(2, Math.round(mediaW * s / 2) * 2), height: Math.max(2, Math.round(mediaH * s / 2) * 2) };
      }
      r = [1, 1];
    }
    const [a, b] = r;
    if (a >= b) return { width: base, height: Math.round(base * b / a / 2) * 2 };
    return { width: Math.round(base * a / b / 2) * 2, height: base };
  }
  function exportSize(size, scale) {
    const s = scale === 2 ? 2 : 1;
    return { width: size.width * s, height: size.height * s };
  }
  function compareVersions(a, b) {
    const pa = String(a || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }
  function pickSetupAsset(assets) {
    if (!Array.isArray(assets)) return null;
    return assets.find(a => a && /^Captionora-\d+\.\d+\.\d+-x64-Setup\.exe$/i.test(a.name || '')) || null;
  }
  function layerVisibleAt(layer, time) {
    if (!layer || layer.visible === false) return false;
    if (time == null || layer.start == null) return true;
    const end = layer.end == null ? Infinity : layer.end;
    return time >= layer.start && time <= end;
  }
  function clampTrim(start, end, duration) {
    duration = Math.max(0, duration || 0);
    let s = Math.min(Math.max(0, start || 0), duration);
    let e = end == null ? duration : Math.min(Math.max(0, end), duration);
    if (e < s + 0.1) e = Math.min(duration, s + 0.1);
    if (e - s < 0.1) s = Math.max(0, e - 0.1);
    return { start: +s.toFixed(3), end: +e.toFixed(3) };
  }
  let seq = 0;
  function uid(prefix) { return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + (++seq).toString(36) + Math.random().toString(36).slice(2, 7); }
  function defaultFilters() { return { brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0, grayscale: 0, sepia: 0, invert: 0 }; }
  function filterCss(f) {
    f = Object.assign(defaultFilters(), f || {});
    return `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturation}%) hue-rotate(${f.hue}deg) blur(${f.blur}px) grayscale(${f.grayscale}%) sepia(${f.sepia}%) invert(${f.invert}%)`;
  }
  /* Bundled fonts (offline, in src/renderer/fonts). Families here MUST match
     the @font-face rules in styles.css and the files on disk — test/fonts.test.js
     enforces it. Licenses: SIL OFL 1.1 except Luckiest Guy + Permanent Marker
     (Apache 2.0); full texts in src/renderer/fonts/licenses/. These are
     third-party open-license fonts, not original to Captionora. */
  const BUNDLED_FONTS = [
    { family: 'Nunito', label: 'Nunito', category: 'App / clean rounded', file: 'nunito.ttf', license: 'OFL-1.1', ui: true },
    { family: 'Quicksand', label: 'Quicksand', category: 'App / geometric rounded', file: 'quicksand.ttf', license: 'OFL-1.1', ui: true },
    { family: 'Bricolage Grotesque', label: 'Bricolage Grotesque', category: 'App / characterful', file: 'bricolage.ttf', license: 'OFL-1.1', ui: true },
    { family: 'Outfit', label: 'Outfit', category: 'App / modern geometric', file: 'outfit.ttf', license: 'OFL-1.1', ui: true },
    { family: 'Anton', label: 'Anton', category: 'Classic meme / heavy condensed', file: 'anton.ttf', license: 'OFL-1.1' },
    { family: 'Bebas Neue', label: 'Bebas Neue', category: 'Tall condensed', file: 'bebas.ttf', license: 'OFL-1.1' },
    { family: 'Archivo Black', label: 'Archivo Black', category: 'Bold sans / news', file: 'archivo-black.ttf', license: 'OFL-1.1' },
    { family: 'Luckiest Guy', label: 'Luckiest Guy', category: 'Comic pop', file: 'luckiest.ttf', license: 'Apache-2.0' },
    { family: 'Bangers', label: 'Bangers', category: 'Comic', file: 'bangers.ttf', license: 'OFL-1.1' },
    { family: 'Fredoka', label: 'Fredoka', category: 'Rounded bold', file: 'fredoka.ttf', license: 'OFL-1.1' },
    { family: 'Permanent Marker', label: 'Permanent Marker', category: 'Marker', file: 'marker.ttf', license: 'Apache-2.0' },
    { family: 'Caveat', label: 'Caveat', category: 'Handwritten', file: 'caveat.ttf', license: 'OFL-1.1' },
    { family: 'Audiowide', label: 'Audiowide', category: 'Neon / future', file: 'audiowide.ttf', license: 'OFL-1.1' },
    { family: 'Playfair Display', label: 'Playfair Display', category: 'Elegant serif / quote', file: 'playfair.ttf', license: 'OFL-1.1' },
    { family: 'Cinzel', label: 'Cinzel', category: 'Elegant caps serif', file: 'cinzel.ttf', license: 'OFL-1.1' },
    { family: 'Creepster', label: 'Creepster', category: 'Horror', file: 'creepster.ttf', license: 'OFL-1.1' },
    { family: 'Pacifico', label: 'Pacifico', category: 'Retro script', file: 'pacifico.ttf', license: 'OFL-1.1' },
    { family: 'Lobster', label: 'Lobster', category: 'Bold script', file: 'lobster.ttf', license: 'OFL-1.1' },
    { family: 'Righteous', label: 'Righteous', category: 'Retro bold', file: 'righteous.ttf', license: 'OFL-1.1' },
    { family: 'Space Mono', label: 'Space Mono', category: 'Monospace', file: 'space-mono.ttf', extraFile: 'space-mono-bold.ttf', license: 'OFL-1.1' },
  ];
  const fontStack = family => '"' + family + '", "Nunito", sans-serif';
  /* Old projects named system fonts; map them to the bundled equivalents so
     a saved meme looks the same on every PC. */
  const LEGACY_FONT_MAP = [
    [/impact/i, 'Anton'], [/arial black/i, 'Archivo Black'], [/comic/i, 'Bangers'],
    [/verdana|geneva/i, 'Audiowide'], [/georgia|times|(?<!sans-)serif/i, 'Playfair Display'],
    [/courier|mono/i, 'Space Mono'], [/trebuchet/i, 'Fredoka'],
    [/system-ui|segoe|roboto|helvetica|arial|sans-serif/i, 'Nunito'],
  ];
  function normalizeFont(font) {
    const f = String(font || '');
    const first = (f.match(/"([^"]+)"/) || [])[1] || f.split(',')[0].trim();
    const hit = BUNDLED_FONTS.find(b => b.family === first);
    if (hit) return fontStack(hit.family);
    for (const [re, fam] of LEGACY_FONT_MAP) if (re.test(f)) return fontStack(fam);
    return fontStack('Anton');
  }
  const TEXT_STYLES = {
    classic: { label: 'Classic Meme', font: fontStack('Anton'), color: '#ffffff', stroke: '#000000', strokeWidth: 0.14, uppercase: true, shadow: 0, pill: '' },
    pop: { label: 'Bold Pop', font: fontStack('Luckiest Guy'), color: '#ffe93d', stroke: '#1a1a2e', strokeWidth: 0.1, uppercase: true, shadow: 0.35, pill: '' },
    comic: { label: 'Comic', font: fontStack('Bangers'), color: '#ffffff', stroke: '#222222', strokeWidth: 0.06, uppercase: false, shadow: 0.2, pill: '' },
    neon: { label: 'Neon', font: fontStack('Audiowide'), color: '#7df9ff', stroke: '#ff2fb3', strokeWidth: 0.05, uppercase: true, shadow: 0.9, pill: '' },
    minimal: { label: 'Minimal', font: fontStack('Nunito'), color: '#ffffff', stroke: '', strokeWidth: 0, uppercase: false, shadow: 0.45, pill: 'rgba(0,0,0,0.45)' },
    news: { label: 'Breaking News', font: fontStack('Archivo Black'), color: '#ffffff', stroke: '', strokeWidth: 0, uppercase: true, shadow: 0, pill: '#c8102e' },
    condensed: { label: 'Tall Condensed', font: fontStack('Bebas Neue'), color: '#ffffff', stroke: '#000000', strokeWidth: 0.1, uppercase: true, shadow: 0.2, pill: '' },
    rounded: { label: 'Rounded', font: fontStack('Fredoka'), color: '#ffffff', stroke: '#7c3aed', strokeWidth: 0.08, uppercase: false, shadow: 0.3, pill: '' },
    marker: { label: 'Marker', font: fontStack('Permanent Marker'), color: '#111827', stroke: '', strokeWidth: 0, uppercase: false, shadow: 0, pill: '' },
    handwritten: { label: 'Handwritten', font: fontStack('Caveat'), color: '#ffffff', stroke: 'rgba(0,0,0,0.55)', strokeWidth: 0.04, uppercase: false, shadow: 0.35, pill: '' },
    quote: { label: 'Quote Serif', font: fontStack('Playfair Display'), color: '#ffffff', stroke: '', strokeWidth: 0, uppercase: false, shadow: 0.45, pill: '' },
    elegant: { label: 'Elegant Caps', font: fontStack('Cinzel'), color: '#f5d67b', stroke: '#3a2a05', strokeWidth: 0.05, uppercase: true, shadow: 0.4, pill: '' },
    horror: { label: 'Horror', font: fontStack('Creepster'), color: '#a7f36d', stroke: '#10240a', strokeWidth: 0.07, uppercase: false, shadow: 0.6, pill: '' },
    retro: { label: 'Retro Script', font: fontStack('Pacifico'), color: '#fff7cc', stroke: '#b45309', strokeWidth: 0.06, uppercase: false, shadow: 0.4, pill: '' },
    script: { label: 'Bold Script', font: fontStack('Lobster'), color: '#ffffff', stroke: '#831843', strokeWidth: 0.06, uppercase: false, shadow: 0.4, pill: '' },
    vintage: { label: 'Retro Bold', font: fontStack('Righteous'), color: '#ffffff', stroke: '#0f766e', strokeWidth: 0.08, uppercase: true, shadow: 0.35, pill: '' },
    mono: { label: 'Monospace', font: fontStack('Space Mono'), color: '#a7f36d', stroke: '', strokeWidth: 0, uppercase: false, shadow: 0, pill: 'rgba(0,0,0,0.6)' },
  };
  function makeTextLayer(text, preset, pos) {
    const s = TEXT_STYLES[preset] || TEXT_STYLES.classic;
    return Object.assign({
      id: uid('text'), type: 'text', text: text || 'Your text', x: 0.08, y: 0.06, w: 0.84, h: 0.16,
      rotation: 0, visible: true, locked: false, opacity: 1, fontSize: 0.075, align: 'center',
      letterSpacing: 0, bold: true, italic: false, start: null, end: null, styleName: preset || 'classic',
    }, JSON.parse(JSON.stringify(s)), pos || {});
  }
  function moveLayer(layers, id, dir) { // dir +1 = towards front (end of array)
    const i = layers.findIndex(l => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= layers.length) return layers;
    const out = layers.slice(); const [it] = out.splice(i, 1); out.splice(j, 0, it); return out;
  }
  function duplicateLayer(layer) {
    const c = JSON.parse(JSON.stringify(layer));
    c.id = uid(layer.type); c.x = Math.min(0.95, (c.x || 0) + 0.03); c.y = Math.min(0.95, (c.y || 0) + 0.03);
    return c;
  }
  function serializeProject(p) {
    return JSON.stringify(Object.assign({}, p, { app: 'Captionora', format: 1 }));
  }
  function parseProject(json) {
    const p = typeof json === 'string' ? JSON.parse(json) : json;
    if (!p || p.app !== 'Captionora' || !Array.isArray(p.layers)) throw new Error('Not a Captionora project file.');
    p.filters = Object.assign(defaultFilters(), p.filters || {});
    p.video = Object.assign({ trimStart: 0, trimEnd: null, speed: 1, muted: false, volume: 1 }, p.video || {});
    p.media = p.media || { kind: 'template', templateId: 'top-bottom' };
    p.aspect = ASPECTS.hasOwnProperty(p.aspect) ? p.aspect : '1:1';
    p.layers.forEach(l => { if (l && l.type === 'text') l.font = normalizeFont(l.font); });
    return p;
  }
  function createHistory(limit) {
    limit = limit || 80;
    let stack = [], idx = -1;
    return {
      push(state) { stack = stack.slice(0, idx + 1); stack.push(state); if (stack.length > limit) stack.shift(); idx = stack.length - 1; },
      undo() { if (idx > 0) idx--; return stack[idx]; },
      redo() { if (idx < stack.length - 1) idx++; return stack[idx]; },
      canUndo() { return idx > 0; }, canRedo() { return idx < stack.length - 1; },
      current() { return stack[idx]; },
    };
  }
  /* Minimal GIF89a encoder: fixed 3-3-2 palette + LZW. frames: [{width,height,data:Uint8ClampedArray RGBA}], delayCs per frame. */
  function encodeGif(frames, delayCs) {
    if (!frames.length) throw new Error('No frames');
    const W = frames[0].width, H = frames[0].height;
    const bytes = [];
    const pushStr = s => { for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i)); };
    const push16 = n => { bytes.push(n & 255, (n >> 8) & 255); };
    pushStr('GIF89a'); push16(W); push16(H); bytes.push(0xf7, 0, 0);
    for (let i = 0; i < 256; i++) bytes.push(((i >> 5) & 7) * 36, ((i >> 2) & 7) * 36, (i & 3) * 85);
    pushStr('\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00'); // loop forever
    for (const fr of frames) {
      bytes.push(0x21, 0xf9, 4, 0); push16(delayCs || 10); bytes.push(0, 0);
      bytes.push(0x2c); push16(0); push16(0); push16(W); push16(H); bytes.push(0);
      const idx = new Uint8Array(W * H);
      const d = fr.data;
      for (let i = 0, p = 0; i < idx.length; i++, p += 4) idx[i] = ((d[p] >> 5) << 5) | ((d[p + 1] >> 5) << 2) | (d[p + 2] >> 6);
      bytes.push(8); // LZW min code size
      // LZW
      let codeSize = 9; const clear = 256, eoi = 257;
      let dict = new Map(); let next = 258;
      let bitBuf = 0, bitCnt = 0; const block = [];
      const emit = code => {
        bitBuf |= code << bitCnt; bitCnt += codeSize;
        while (bitCnt >= 8) { block.push(bitBuf & 255); bitBuf >>= 8; bitCnt -= 8; }
      };
      emit(clear);
      let prefix = idx[0];
      for (let i = 1; i < idx.length; i++) {
        const k = idx[i]; const key = prefix * 256 + k;
        if (dict.has(key)) { prefix = dict.get(key); continue; }
        emit(prefix);
        if (next < 4096) {
          dict.set(key, next++);
          if (next - 1 >= (1 << codeSize) && codeSize < 12) codeSize++;
        } else { emit(clear); dict = new Map(); next = 258; codeSize = 9; }
        prefix = k;
      }
      emit(prefix); emit(eoi);
      if (bitCnt > 0) block.push(bitBuf & 255);
      for (let i = 0; i < block.length; i += 255) {
        const chunk = block.slice(i, i + 255); bytes.push(chunk.length); for (const b of chunk) bytes.push(b);
      }
      bytes.push(0);
    }
    bytes.push(0x3b);
    return new Uint8Array(bytes);
  }
  return { ASPECTS, canvasSize, exportSize, compareVersions, pickSetupAsset, layerVisibleAt, clampTrim, uid, defaultFilters, filterCss, TEXT_STYLES, BUNDLED_FONTS, fontStack, normalizeFont, makeTextLayer, moveLayer, duplicateLayer, serializeProject, parseProject, createHistory, encodeGif };
});
