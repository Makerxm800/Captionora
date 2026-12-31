'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../src/shared/core');
const root = path.join(__dirname, '..');
const fontsDir = path.join(root, 'src', 'renderer', 'fonts');
const css = fs.readFileSync(path.join(root, 'src', 'renderer', 'styles.css'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'src', 'renderer', 'app.js'), 'utf8');

test('font library is generous and distinct', () => {
  assert.ok(C.BUNDLED_FONTS.length >= 16 && C.BUNDLED_FONTS.length <= 24, C.BUNDLED_FONTS.length);
  assert.strictEqual(new Set(C.BUNDLED_FONTS.map(f => f.family)).size, C.BUNDLED_FONTS.length);
  assert.ok(C.BUNDLED_FONTS.filter(f => f.ui).length >= 3, 'selectable whole-app fonts');
  for (const cat of [/condensed/i, /comic/i, /marker/i, /handwritten/i, /neon|future/i,
    /serif/i, /rounded/i, /horror/i, /retro/i, /monospace/i, /elegant/i, /bold sans/i]) {
    assert.ok(C.BUNDLED_FONTS.some(f => cat.test(f.category)), String(cat));
  }
});
test('every bundled font file + license exists and is a real TTF', () => {
  for (const f of C.BUNDLED_FONTS) {
    for (const file of [f.file, f.extraFile].filter(Boolean)) {
      const p = path.join(fontsDir, file);
      assert.ok(fs.existsSync(p), file);
      const buf = fs.readFileSync(p);
      assert.ok(buf.length > 20000, file + ' too small: ' + buf.length);
      assert.strictEqual(buf.readUInt32BE(0), 0x00010000, file + ' not TrueType');
    }
    const lic = fs.readdirSync(path.join(fontsDir, 'licenses'))
      .find(n => n.startsWith(f.file.replace('.ttf', '') + '-'));
    assert.ok(lic, 'license for ' + f.family);
    const text = fs.readFileSync(path.join(fontsDir, 'licenses', lic), 'utf8');
    if (f.license === 'OFL-1.1') assert.match(text, /SIL Open Font License/);
    else assert.match(text, /Apache License/);
  }
});
test('@font-face families exactly match the picker list (relative paths only)', () => {
  const faces = [...css.matchAll(/@font-face\{font-family:"([^"]+)";src:url\("([^"]+)"\)/g)]
    .map(m => ({ family: m[1], url: m[2] }));
  assert.deepStrictEqual([...new Set(faces.map(f => f.family))].sort(),
    C.BUNDLED_FONTS.map(f => f.family).sort());
  for (const face of faces) {
    assert.match(face.url, /^fonts\/[a-z0-9-]+\.ttf$/, face.url); // file:// safe, no query/CDN
    assert.ok(fs.existsSync(path.join(root, 'src', 'renderer', face.url)), face.url);
  }
  assert.doesNotMatch(css + appJs, /fonts\.googleapis|fonts\.gstatic|@import\s+url\(http/);
});
test('whole app chrome uses the bundled UI font variable', () => {
  assert.match(css, /--ui-font:"Nunito"/);
  assert.match(css, /body\{font-family:var\(--ui-font\)/);
  assert.match(css, /button,input,select,textarea\{font-family:var\(--ui-font\)/);
  assert.doesNotMatch(css, /font-family:system-ui/);
  assert.match(appJs, /setProperty\('--ui-font'/);
  assert.match(appJs, /settings\.uiFont/);
});
test('presets + legacy projects use bundled fonts only', () => {
  const families = new Set(C.BUNDLED_FONTS.map(f => f.family));
  for (const s of Object.values(C.TEXT_STYLES)) {
    assert.ok(families.has(s.font.match(/"([^"]+)"/)[1]), s.label + ' -> ' + s.font);
  }
  assert.strictEqual(C.normalizeFont('Impact, "Arial Black", sans-serif'), '"Anton", "Nunito", sans-serif');
  assert.strictEqual(C.normalizeFont('"Comic Sans MS", cursive'), '"Bangers", "Nunito", sans-serif');
  assert.strictEqual(C.normalizeFont('Georgia, serif'), '"Playfair Display", "Nunito", sans-serif');
  assert.strictEqual(C.normalizeFont('system-ui, sans-serif'), '"Nunito", "Nunito", sans-serif');
  const p = C.parseProject(JSON.stringify({ app: 'Captionora', aspect: '1:1',
    layers: [{ type: 'text', text: 'x', font: 'Verdana' }] }));
  assert.match(p.layers[0].font, /Audiowide/);
  assert.strictEqual(C.normalizeFont('"Anton", "Nunito", sans-serif'), '"Anton", "Nunito", sans-serif');
});
test('exports wait for real fonts', () => {
  assert.match(appJs, /document\.fonts\.load/);
  assert.match(appJs, /document\.fonts\.ready/);
  for (const fn of ['exportImage', 'copyImage', 'exportVideo', 'exportGif']) {
    const body = appJs.slice(appJs.indexOf('async function ' + fn));
    assert.match(body.slice(0, 300), /await ensureFontsLoaded\(\)/, fn);
  }
});
