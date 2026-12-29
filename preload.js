const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  pickBackground: () => ipcRenderer.invoke('pick-background'),
  removeBackground: () => ipcRenderer.invoke('remove-background'),
  pickFiles: () => ipcRenderer.invoke('pick-files'),
  pickImage: () => ipcRenderer.invoke('pick-image'),
  toggleDevTools: () => ipcRenderer.invoke('toggle-devtools'),
  ytCheck: () => ipcRenderer.invoke('yt-check'),
  ytSearch: (query) => ipcRenderer.invoke('yt-search', query),
  ytDownload: (id) => ipcRenderer.invoke('yt-download', id),
  ytSuggest: (info) => ipcRenderer.invoke('yt-suggest', info),

  // drag and drop from Windows (Electron no longer gives File.path, so we ask webUtils)
  importPaths: (paths) => ipcRenderer.invoke('import-paths', paths),
  getPathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },

  // download folder
  getDownloadDir: () => ipcRenderer.invoke('get-download-dir'),
  pickDownloadDir: () => ipcRenderer.invoke('pick-download-dir'),
  resetDownloadDir: () => ipcRenderer.invoke('reset-download-dir'),
  openDownloadDir: () => ipcRenderer.invoke('open-download-dir'),

  // song pictures
  pickSongCover: () => ipcRenderer.invoke('pick-song-cover'),
  deleteCover: (url) => ipcRenderer.invoke('delete-cover', url),
  clearCovers: () => ipcRenderer.invoke('clear-covers'),
  readTags: (url) => ipcRenderer.invoke('read-tags', url),

  // lyrics
  getLyrics: (url) => ipcRenderer.invoke('lyrics-get', url),
  saveLyrics: (url, text) => ipcRenderer.invoke('lyrics-save', url, text),
  fetchLyrics: (info) => ipcRenderer.invoke('lyrics-fetch', info),
  deleteLyrics: (url) => ipcRenderer.invoke('lyrics-delete', url),
  clearLyrics: () => ipcRenderer.invoke('clear-lyrics'),
});