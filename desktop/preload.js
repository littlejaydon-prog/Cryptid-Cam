// The only things the game page can ask of the desktop app: unlock a Steam achievement, and quit.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bnwSteam', {
  desktop: true,
  unlock: id => ipcRenderer.send('steam-unlock', String(id)),
  quit: () => ipcRenderer.send('app-quit')
});
