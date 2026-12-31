'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { spawn } = require('child_process');
const core = require('./shared/core');

let win = null;
const isPortable = !!process.env.PORTABLE_EXECUTABLE_DIR;

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 980, minHeight: 640,
    frame: false, backgroundColor: '#101018', show: false,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => win.webContents.send('win:maximized', true));
  win.on('unmaximize', () => win.webContents.send('win:maximized', false));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

ipcMain.on('win:minimize', () => win && win.minimize());
ipcMain.on('win:toggle-maximize', () => { if (!win) return; win.isMaximized() ? win.unmaximize() : win.maximize(); });
ipcMain.on('win:close', () => win && win.close());
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, portable: isPortable }));

async function saveBuffer(defaultName, filters, base64) {
  const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters });
  if (r.canceled || !r.filePath) return { canceled: true };
  await fs.promises.writeFile(r.filePath, Buffer.from(base64, 'base64'));
  return { canceled: false, path: r.filePath };
}
ipcMain.handle('file:save', (_e, { name, filters, base64 }) => saveBuffer(name, filters, base64));
ipcMain.handle('file:open-media', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      { name: 'Images & videos', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'mp4', 'webm', 'mov', 'mkv'] },
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
      { name: 'Videos', extensions: ['mp4', 'webm', 'mov', 'mkv'] },
    ],
  });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  const p = r.filePaths[0];
  const ext = path.extname(p).slice(1).toLowerCase();
  const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska' }[ext] || 'application/octet-stream';
  const data = await fs.promises.readFile(p);
  return { canceled: false, name: path.basename(p), mime, dataUrl: `data:${mime};base64,${data.toString('base64')}` };
});
ipcMain.handle('file:open-project', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Captionora project', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  return { canceled: false, text: await fs.promises.readFile(r.filePaths[0], 'utf8') };
});
ipcMain.handle('clipboard:image', (_e, dataUrl) => {
  const img = nativeImage.createFromDataURL(dataUrl);
  if (img.isEmpty()) return false;
  clipboard.writeImage(img); return true;
});
ipcMain.handle('shell:open', (_e, url) => {
  if (!/^https:\/\/github\.com\/Makerxm800\/Captionora(\/|$)/.test(url)) return false;
  shell.openExternal(url); return true;
});

/* ---------- Updates: manual check vs Makerxm800/Captionora latest release ---------- */
function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Captionora', Accept: 'application/vnd.github+json' } }, res => {
      if (res.statusCode === 404) { res.resume(); return resolve(null); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('GitHub replied ' + res.statusCode)); }
      let body = ''; res.on('data', c => body += c); res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
ipcMain.handle('update:check', async () => {
  const current = app.getVersion();
  let rel;
  try { rel = await getJson('https://api.github.com/repos/Makerxm800/Captionora/releases/latest'); }
  catch (e) { return { state: 'offline', current, message: 'Could not reach GitHub. Check your connection and try again.' }; }
  if (!rel) return { state: 'none', current, message: 'No release published yet.' };
  const latest = String(rel.tag_name || '').replace(/^v/i, '');
  const asset = core.pickSetupAsset(rel.assets || []);
  const newer = core.compareVersions(latest, current) > 0;
  return {
    state: newer ? 'available' : 'uptodate', current, latest,
    notes: (rel.body || '').slice(0, 4000), releaseUrl: rel.html_url,
    asset: asset ? { name: asset.name, size: asset.size, url: asset.browser_download_url } : null,
    canSilentInstall: process.platform === 'win32' && !isPortable && !!asset,
    portable: isPortable, platform: process.platform,
  };
});
function download(url, dest, onProgress, redirects) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Captionora' } }, res => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && (redirects || 0) < 6) {
        res.resume(); return resolve(download(res.headers.location, dest, onProgress, (redirects || 0) + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('Download failed (' + res.statusCode + ')')); }
      const total = parseInt(res.headers['content-length'] || '0', 10);
      let got = 0; const out = fs.createWriteStream(dest);
      res.on('data', c => { got += c.length; if (total) onProgress(got / total); });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve(got)));
      out.on('error', reject);
    }).on('error', reject);
  });
}
ipcMain.handle('update:install', async (_e, asset) => {
  if (process.platform !== 'win32' || isPortable) return { ok: false, message: 'Silent install is Windows Setup only. Open the release page instead.' };
  if (!asset || !/^Captionora-\d+\.\d+\.\d+-x64-Setup\.exe$/i.test(asset.name || '') ||
      !/^https:\/\/github\.com\/Makerxm800\/Captionora\/releases\/download\//.test(asset.url || '')) {
    return { ok: false, message: 'That file is not the official Captionora Setup. Nothing was downloaded.' };
  }
  const dest = path.join(app.getPath('temp'), asset.name);
  try {
    const got = await download(asset.url, dest, p => win && win.webContents.send('update:progress', p));
    if (asset.size && got !== asset.size) return { ok: false, message: 'Download size did not match the release. Nothing was installed.' };
  } catch (e) { return { ok: false, message: e.message }; }
  // Silent NSIS install, then relaunch Captionora. Fall back to the normal wizard if spawn fails.
  const exe = process.execPath;
  const script = `Start-Sleep -Milliseconds 600; Start-Process -FilePath '${dest.replace(/'/g, "''")}' -ArgumentList '/S' -Wait; Start-Process -FilePath '${exe.replace(/'/g, "''")}'`;
  try {
    const child = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', script], { detached: true, stdio: 'ignore' });
    child.unref();
    setTimeout(() => app.quit(), 400);
    return { ok: true, message: 'Installing silently. Captionora will close and reopen.' };
  } catch (e) {
    shell.openPath(dest);
    return { ok: false, message: 'Silent install could not start, so the normal installer was opened instead.' };
  }
});
