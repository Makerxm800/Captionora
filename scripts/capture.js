'use strict';
/* Proof run: launches the real renderer in Electron, drives it through the
   same hooks a user flow uses, exports a real meme + video + GIF, and
   captures the screenshot set. Run: xvfb-run -a npx electron scripts/capture.js --no-sandbox */
const { app, BrowserWindow, ipcMain } = require('electron');
// Same IPC surface as src/main.js (dialogs stubbed: proof run uses hooks, not dialogs)
ipcMain.handle('app:info', () => ({ version: '1.0.0', platform: process.platform, portable: false }));
ipcMain.handle('update:check', () => ({ state: 'none', current: '1.0.0', message: 'No release published yet.' }));
ipcMain.handle('file:save', () => ({ canceled: true }));
ipcMain.handle('file:open-media', () => ({ canceled: true }));
ipcMain.handle('file:open-project', () => ({ canceled: true }));
ipcMain.handle('clipboard:image', () => true);
ipcMain.handle('shell:open', () => true);
ipcMain.handle('update:install', () => ({ ok: false, message: 'stub' }));
ipcMain.on('win:minimize', () => {}); ipcMain.on('win:toggle-maximize', () => {}); ipcMain.on('win:close', () => {});
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const shots = path.join(root, 'docs', 'screenshots');
const preview = path.join(root, 'preview');
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(preview, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const consoleErrors = [];
const proofFailures = [];
const rendererRoot = process.env.CAPTIONORA_RENDERER_ROOT || path.join(root, 'src', 'renderer');
const proofOnly = process.env.CAPTIONORA_PROOF_ONLY === '1';

async function main() {
  const win = new BrowserWindow({
    width: 1440, height: 920, frame: false, show: true, backgroundColor: '#101018',
    webPreferences: { preload: path.join(rendererRoot, '..', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) consoleErrors.push(msg); });
  await win.loadFile(path.join(rendererRoot, 'index.html'));
  await sleep(900);
  const js = code => win.webContents.executeJavaScript(code);
  const shot = async (file) => {
    await sleep(450);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(file, img.toPNG());
    console.log('shot', path.relative(root, file), img.getSize());
  };
  const rectOf = sel => js(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()`);
  const cropShot = async (sel, file, pad) => {
    const r = await rectOf(sel);
    const img = await win.webContents.capturePage({
      x: Math.max(0, Math.floor(r.x - pad)), y: Math.max(0, Math.floor(r.y - pad)),
      width: Math.ceil(r.width + pad * 2), height: Math.ceil(r.height + pad * 2),
    });
    fs.writeFileSync(file, img.toPNG());
  };
  const hover = async sel => {
    const r = await rectOf(sel);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.floor(r.x + r.width / 2), y: Math.floor(r.y + r.height / 2) });
    await sleep(350);
  };
  const unhover = async () => { win.webContents.sendInputEvent({ type: 'mouseMove', x: 400, y: 400 }); await sleep(300); };

  const overflowAudit = label => js(`(() => {
    const bad = [];
    document.querySelectorAll('button,.tpl-card span,.brand-text strong,.brand-text small,.panel-title,.style-item,.chip,.seg button,.rail-btn,#toastText')
      .forEach(el => { if (el.offsetParent !== null && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'hidden')
        bad.push(el.tagName + '.' + el.className + ':' + el.textContent.trim().slice(0, 40) + ' ' + el.scrollWidth + '>' + el.clientWidth); });
    return bad;
  })()`).then(bad => { console.log('overflow', label, JSON.stringify(bad)); if (bad.length) proofFailures.push('overflow ' + label + ': ' + bad.join('; ')); });

  // Font proof: every bundled font loads, checks, and measures unlike fallback
  const proof = await js('window.__captionora.fontProof()');
  console.log('FONT PROOF', JSON.stringify(proof));
  for (const f of proof) if (!f.check || !f.differsFromFallback) proofFailures.push('font failed: ' + JSON.stringify(f));
  if (proof.length < 16) proofFailures.push('only ' + proof.length + ' fonts');

  // Whole-app UI font: default Nunito everywhere, switch applies + persists
  await js('window.__captionora.seedHero()');
  let ui = await js('window.__captionora.uiFontState()');
  console.log('UI FONT default', JSON.stringify(ui));
  for (const [k, v] of Object.entries(ui)) if (k !== 'setting' && v && !v.includes('Nunito')) proofFailures.push('chrome not Nunito: ' + k + '=' + v);
  await js(`window.__captionora.setUiFont('Quicksand')`); await sleep(300);
  ui = await js('window.__captionora.uiFontState()');
  const persisted = await js(`JSON.parse(localStorage.getItem('captionora-settings')).uiFont`);
  console.log('UI FONT switched', JSON.stringify(ui), 'persisted=', persisted);
  if (!ui.body.includes('Quicksand') || !ui.rail.includes('Quicksand') || persisted !== 'Quicksand') proofFailures.push('ui font switch/persist failed');
  await js(`window.__captionora.setUiFont('Nunito')`); await sleep(300);
  await overflowAudit('initial');
  if (proofOnly) {
    await shot(path.join(preview, 'packaged-hero.png'));
    const pageErrors0 = await js('window.__captionora.errors');
    console.log(JSON.stringify({ consoleErrors, pageErrors: pageErrors0, proofFailures }));
    app.exit(consoleErrors.length || pageErrors0.length || proofFailures.length ? 2 : 0);
    return;
  }

  // Hero (1:1) — dark, seeded template meme
  await js('window.__captionora.seedHero()');
  win.setSize(1280, 1280); await sleep(700);
  await shot(path.join(shots, 'hero.png'));
  win.setSize(1440, 920); await sleep(600);

  // Templates gallery (dark)
  await js(`window.__captionora.setAppearance('dark'); window.__captionora.openPanel('templates')`);
  await shot(path.join(shots, 'templates.png'));

  // Editor with layers + selection (dark)
  await js(`window.__captionora.openPanel('layers'); window.__captionora.selectFirstText()`);
  await shot(path.join(shots, 'editor.png'));
  await js(`document.querySelector('#pFontList').scrollIntoView({block:'center'})`); await sleep(400);
  await shot(path.join(preview, 'font-picker.png'));
  await overflowAudit('editor-font-picker');

  // Light theme
  await js(`window.__captionora.setAppearance('light'); window.__captionora.deselect(); window.__captionora.openPanel('templates')`); await sleep(900);
  await shot(path.join(shots, 'light.png'));
  await overflowAudit('light-templates');

  // X-button crops: window X + popup X, normal + hover, both themes
  for (const theme of ['dark', 'light']) {
    await js(`window.__captionora.setAppearance('${theme}')`); await sleep(900);
    await unhover();
    await cropShot('#winClose', path.join(preview, `x-${theme}-win-normal.png`), 26);
    await hover('#winClose');
    await cropShot('#winClose', path.join(preview, `x-${theme}-win-hover.png`), 26);
    await unhover();
    await js('window.__captionora.openSettings()'); await sleep(600);
    await cropShot('#popupClose', path.join(preview, `x-${theme}-popup-normal.png`), 26);
    await hover('#popupClose');
    await cropShot('#popupClose', path.join(preview, `x-${theme}-popup-hover.png`), 26);
    await unhover();
    if (theme === 'dark') {
      await shot(path.join(shots, 'settings.png'));
      await overflowAudit('settings-dark');
      const ui2 = await js('window.__captionora.uiFontState()');
      console.log('UI FONT settings', JSON.stringify(ui2));
      for (const k of ['popup', 'popupTitle', 'toast']) if (ui2[k] && !ui2[k].includes('Nunito')) proofFailures.push('settings chrome not Nunito: ' + k);
    }
    await js('window.__captionora.closePopup()'); await sleep(400);
  }

  // Library popup + toast (whole-app font proof)
  await js(`window.__captionora.openLibrary(); window.__captionora.showToast('Project saved — Nunito everywhere')`);
  await sleep(600);
  await shot(path.join(preview, 'library-toast.png'));
  await overflowAudit('library-toast');
  await js('window.__captionora.closePopup()'); await sleep(400);

  // Sample meme: import generated image + captions + export PNG
  await js(`window.__captionora.setAppearance('dark')`);
  const imgB64 = fs.readFileSync(path.join(preview, 'sample-input.png')).toString('base64');
  await js(`window.__captionora.importDataUrl('data:image/png;base64,${imgB64}', 'sample-input.png', 'image/png')`);
  await sleep(500);
  await js(`window.__captionora.setCaptions('WHEN THE CAT', 'SEES THE SNACKS')`);
  await sleep(400);
  const png = await js('window.__captionora.exportPngDataUrl()');
  fs.writeFileSync(path.join(preview, 'sample-meme.png'), Buffer.from(png.split(',')[1], 'base64'));
  console.log('sample meme exported');

  // Video: import generated clip, timed caption, screenshot, export video + GIF
  const vidB64 = fs.readFileSync(path.join(preview, 'sample-input.mp4')).toString('base64');
  await js(`window.__captionora.importDataUrl('data:video/mp4;base64,${vidB64}', 'sample-input.mp4', 'video/mp4')`);
  await sleep(900);
  await js(`window.__captionora.setTrim(0, 3); window.__captionora.addTimedCaption('TIMED CAPTION!', 0.5, 2.5); window.__captionora.openPanel('layers'); window.__captionora.seek(1.5)`);
  await js("document.querySelector('#toastClose').click()"); await sleep(700);
  await shot(path.join(shots, 'video.png'));
  const vid = await js('window.__captionora.exportVideoBase64()');
  fs.writeFileSync(path.join(preview, 'sample-video.' + vid.ext), Buffer.from(vid.base64, 'base64'));
  console.log('video exported', vid.ext, vid.size, 'audioIncluded=', vid.audioIncluded);
  const gif = await js('window.__captionora.exportGifBase64()');
  fs.writeFileSync(path.join(preview, 'sample.gif'), Buffer.from(gif.base64, 'base64'));
  console.log('gif exported', gif.size);

  // Font preview sheet: old system vs new UI, then every bundled font, same words/size
  const sheetUrl = await js(`(async () => {
    const sample = 'Captionora — Make memes that slap 123';
    const list = window.CaptionoraCore.BUNDLED_FONTS;
    const W = 1500, rowH = 80, headH = 118;
    const rows = 2 + list.length;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = headH + rows * rowH + 30;
    const c = cv.getContext('2d');
    c.fillStyle = '#14141f'; c.fillRect(0, 0, W, cv.height);
    c.fillStyle = '#ffffff'; c.font = '1000 44px "Nunito", sans-serif'; c.textBaseline = 'middle';
    c.fillText('Captionora fonts — same words, same size', 36, 52);
    c.fillStyle = '#a3a3bc'; c.font = '700 21px "Nunito", sans-serif';
    c.fillText('Whole app now uses Nunito (switchable in Settings). All 20 fonts below are bundled offline.', 36, 92);
    const drawRow = (i, label, meta, font, color) => {
      const y = headH + i * rowH;
      if (i % 2 === 0) { c.fillStyle = 'rgba(255,255,255,.045)'; c.fillRect(0, y, W, rowH); }
      c.fillStyle = '#c9c9dd'; c.font = '800 19px "Nunito", sans-serif';
      c.fillText(label, 36, y + rowH / 2 - 11);
      c.fillStyle = '#8b8ba3'; c.font = '700 14px "Nunito", sans-serif';
      c.fillText(meta, 36, y + rowH / 2 + 15);
      c.fillStyle = color || '#ffffff'; c.font = font;
      c.fillText(sample, 330, y + rowH / 2 + 2);
    };
    drawRow(0, 'OLD', 'system font (before)', '400 36px system-ui, "Segoe UI", Roboto, Arial, sans-serif', '#9a9ab0');
    drawRow(1, 'NEW APP FONT', 'Nunito — whole app', '800 36px "Nunito", sans-serif', '#ffd166');
    list.forEach((f, i) => drawRow(i + 2, f.label, f.category + ' · ' + f.license, (f.ui ? '800' : '400') + ' 36px "' + f.family + '", sans-serif'));
    return cv.toDataURL('image/png');
  })()`);
  fs.writeFileSync(path.join(preview, 'font-preview-sheet.png'), Buffer.from(sheetUrl.split(',')[1], 'base64'));
  console.log('font preview sheet written');

  const pageErrors = await js('window.__captionora.errors');
  const layers = await js('window.__captionora.layerCount()');
  console.log(JSON.stringify({ consoleErrors, pageErrors, layers, proofFailures }));
  app.exit(consoleErrors.length || pageErrors.length || proofFailures.length ? 2 : 0);
}
app.whenReady().then(main).catch(e => { console.error(e); app.exit(1); });
