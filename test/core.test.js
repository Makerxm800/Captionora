'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const C = require('../src/shared/core');

test('aspect canvas sizes', () => {
  assert.deepStrictEqual(C.canvasSize('1:1'), { width: 1080, height: 1080 });
  assert.deepStrictEqual(C.canvasSize('16:9'), { width: 1080, height: 608 });
  assert.deepStrictEqual(C.canvasSize('9:16'), { width: 608, height: 1080 });
  assert.deepStrictEqual(C.canvasSize('4:5'), { width: 864, height: 1080 });
  assert.deepStrictEqual(C.canvasSize('original', 1920, 1080), { width: 1080, height: 608 });
  assert.deepStrictEqual(C.canvasSize('original', 0, 0), { width: 1080, height: 1080 });
});
test('export sizing 1x/2x', () => {
  assert.deepStrictEqual(C.exportSize({ width: 1080, height: 608 }, 1), { width: 1080, height: 608 });
  assert.deepStrictEqual(C.exportSize({ width: 1080, height: 608 }, 2), { width: 2160, height: 1216 });
  assert.deepStrictEqual(C.exportSize({ width: 100, height: 100 }, 3), { width: 100, height: 100 });
});
test('version compare', () => {
  assert.strictEqual(C.compareVersions('1.0.0', '1.0.0'), 0);
  assert.strictEqual(C.compareVersions('v1.2.0', '1.1.9'), 1);
  assert.strictEqual(C.compareVersions('1.0.0', '2.0.0'), -1);
  assert.strictEqual(C.compareVersions('1.0.10', '1.0.9'), 1);
  assert.strictEqual(C.compareVersions('', '0.0.1'), -1);
});
test('setup asset matching is exact', () => {
  const assets = [
    { name: 'Captionora-1.1.0-x64-Portable.exe' },
    { name: 'Captionora-1.1.0-x64-Setup.exe' },
    { name: 'Captionora-1.1.0-arm64.dmg' },
    { name: 'evil-Captionora-1.1.0-x64-Setup.exe' },
  ];
  assert.strictEqual(C.pickSetupAsset(assets).name, 'Captionora-1.1.0-x64-Setup.exe');
  assert.strictEqual(C.pickSetupAsset([{ name: 'Captionora-1.1.0-x64-Portable.exe' }]), null);
  assert.strictEqual(C.pickSetupAsset(null), null);
});
test('caption timing visibility', () => {
  const l = { visible: true, start: 1, end: 3 };
  assert.strictEqual(C.layerVisibleAt(l, 0.5), false);
  assert.strictEqual(C.layerVisibleAt(l, 1), true);
  assert.strictEqual(C.layerVisibleAt(l, 3), true);
  assert.strictEqual(C.layerVisibleAt(l, 3.1), false);
  assert.strictEqual(C.layerVisibleAt({ visible: true, start: null }, 99), true);
  assert.strictEqual(C.layerVisibleAt({ visible: false, start: null }, 0), false);
  assert.strictEqual(C.layerVisibleAt(l, null), true);
});
test('trim clamping', () => {
  assert.deepStrictEqual(C.clampTrim(-1, 99, 10), { start: 0, end: 10 });
  assert.deepStrictEqual(C.clampTrim(8, 2, 10), { start: 8, end: 8.1 });
  assert.deepStrictEqual(C.clampTrim(0, null, 5), { start: 0, end: 5 });
});
test('project serialize / parse round trip', () => {
  const p = { id: 'x', name: 'Meme', aspect: '9:16', layers: [C.makeTextLayer('Hi', 'pop')], filters: { brightness: 120 }, video: { speed: 2 } };
  const back = C.parseProject(C.serializeProject(p));
  assert.strictEqual(back.name, 'Meme');
  assert.strictEqual(back.layers[0].text, 'Hi');
  assert.strictEqual(back.filters.brightness, 120);
  assert.strictEqual(back.filters.contrast, 100);
  assert.strictEqual(back.video.speed, 2);
  assert.strictEqual(back.video.volume, 1);
  assert.throws(() => C.parseProject('{"app":"Other","layers":[]}'), /Not a Captionora/);
  assert.throws(() => C.parseProject('not json'));
});
test('undo / redo history', () => {
  const h = C.createHistory(3);
  h.push('a'); h.push('b'); h.push('c');
  assert.strictEqual(h.canUndo(), true);
  assert.strictEqual(h.undo(), 'b');
  assert.strictEqual(h.undo(), 'a');
  assert.strictEqual(h.canUndo(), false);
  assert.strictEqual(h.redo(), 'b');
  h.push('d'); // new branch clears redo
  assert.strictEqual(h.canRedo(), false);
  assert.strictEqual(h.current(), 'd');
});
test('layer ops: move + duplicate', () => {
  const layers = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepStrictEqual(C.moveLayer(layers, 'a', 1).map(l => l.id), ['b', 'a', 'c']);
  assert.deepStrictEqual(C.moveLayer(layers, 'c', 1).map(l => l.id), ['a', 'b', 'c']);
  assert.deepStrictEqual(C.moveLayer(layers, 'missing', 1).map(l => l.id), ['a', 'b', 'c']);
  const src = C.makeTextLayer('Yo', 'classic', { x: 0.1, y: 0.1 });
  const dup = C.duplicateLayer(src);
  assert.notStrictEqual(dup.id, src.id);
  assert.strictEqual(dup.text, 'Yo');
  assert.ok(dup.x > src.x);
});
test('text style presets exist and differ', () => {
  const names = Object.keys(C.TEXT_STYLES);
  assert.ok(names.length >= 16, names.join(','));
  for (const k of ['classic','comic','minimal','neon','news','pop','quote','horror','marker','mono']) assert.ok(names.includes(k), k);
  assert.strictEqual(C.makeTextLayer('x', 'news').pill, '#c8102e');
  assert.strictEqual(C.makeTextLayer('x', 'nope').styleName, 'nope');
});
test('filter css', () => {
  assert.match(C.filterCss({}), /brightness\(100%\)/);
  assert.match(C.filterCss({ grayscale: 100, hue: 30 }), /grayscale\(100%\).*hue-rotate|hue-rotate\(30deg\)/);
});
test('gif encoder produces a valid GIF89a', () => {
  const mk = (r, g, b) => {
    const data = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
    return { width: 8, height: 8, data };
  };
  // noisy frame exercises LZW dictionary growth
  const noise = mk(0, 0, 0);
  for (let i = 0; i < noise.data.length; i++) noise.data[i] = (i * 37) % 256;
  const gif = C.encodeGif([mk(255, 0, 0), noise, mk(0, 0, 255)], 10);
  assert.strictEqual(String.fromCharCode(...gif.slice(0, 6)), 'GIF89a');
  assert.strictEqual(gif[gif.length - 1], 0x3b);
  assert.ok(gif.length > 800); // header + palette + frames
  assert.throws(() => C.encodeGif([], 10), /No frames/);
});
