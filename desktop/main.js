// Bigfoot Night Watch — desktop shell (Electron) for Steam.
// The game itself is the same web build as the website, served from a private app:// address so it works offline,
// saves on the player's machine, and can still reach the multiplayer server.
const { app, BrowserWindow, protocol, net, ipcMain, globalShortcut, Menu } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

// Steam: optional. With the steamworks.js package installed and Steam running, achievements unlock on Steam too.
// Put your real App ID in steam_appid.txt (480 is Valve's public test app, for trying it out).
let steam = null;
function steamInit() {
  try {
    const fs = require('fs');
    const idf = path.join(path.dirname(app.getPath('exe')), 'steam_appid.txt');
    const id = parseInt((fs.existsSync(idf) ? fs.readFileSync(idf, 'utf8') : fs.readFileSync(path.join(__dirname, 'steam_appid.txt'), 'utf8')).trim(), 10);
    const sw = require('steamworks.js');
    steam = sw.init(id || 480);
    try { sw.electronEnableSteamOverlay(); } catch (e) {}
  } catch (e) { steam = null; }
}
ipcMain.on('steam-unlock', (_e, id) => {
  if (!steam || typeof id !== 'string' || !/^[a-zA-Z0-9_]{1,40}$/.test(id)) return;
  try { steam.achievement.activate('ACH_' + id.toUpperCase()); } catch (e) {}
});
ipcMain.on('app-quit', () => app.quit());

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const GAME = path.join(__dirname, 'game');

function createWindow() {
  const win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 960, minHeight: 540,
    backgroundColor: '#000000', show: false, autoHideMenuBar: true, title: 'Bigfoot Night Watch',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
  });
  win.once('ready-to-show', () => { win.show(); });
  win.loadURL('app://bigfoot/index.html');
  // keep the player inside the game: links open nowhere, and the page can't navigate away
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://bigfoot/')) e.preventDefault(); });
  // F11 and Alt+Enter toggle fullscreen
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F11' || (i.alt && i.key === 'Enter')) { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
  return win;
}

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  protocol.handle('app', req => {
    const u = new URL(req.url);
    const p = path.normalize(path.join(GAME, decodeURIComponent(u.pathname)));
    if (!p.startsWith(GAME)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(p).toString());
  });
  steamInit();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
