const { app, BrowserWindow, Menu, Tray, ipcMain, dialog, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pathToFileURL, fileURLToPath } = require('url');

// Reads the tags + embedded picture inside mp3/flac/m4a files.
// Install it with:  npm install music-metadata@7
// If it isn't installed yet, the app still works, it just can't read embedded art.
let mm = null;
try {
  mm = require('music-metadata');
} catch {
  console.warn('music-metadata is not installed: embedded album art will be skipped');
}

// Use the same data folder in dev and in the packaged app.
// If you still have the old "hasiplayer" folder, keep using it so your library, covers and settings
// don't disappear. Otherwise use "lyriq". (To force one, replace the line below with a fixed name.)
{
  const roaming = app.getPath('appData');
  const oldDir = path.join(roaming, 'hasiplayer');
  app.setPath('userData', fs.existsSync(oldDir) ? oldDir : path.join(roaming, 'lyriq'));
}

// Where yt-dlp / ffmpeg / deno live. (When packaged, electron-builder copies bin/ next to the app.)
const binDir = app.isPackaged
  ? path.join(process.resourcesPath, 'bin')
  : path.join(__dirname, 'bin');
const ytdlpPath = path.join(binDir, 'yt-dlp.exe');

// ---------- small settings file (download folder) ----------
const configFile = () => path.join(app.getPath('userData'), 'config.json');

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configFile(), 'utf8')) || {};
  } catch {
    return {};
  }
}
function writeConfig(cfg) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(cfg, null, 2));
}

const defaultDownloadDir = () => path.join(app.getPath('music'), 'LYRIQ');

function getDownloadDir() {
  const d = readConfig().downloadDir;
  return typeof d === 'string' && d ? d : defaultDownloadDir();
}

function downloadDirInfo() {
  return { dir: getDownloadDir(), isDefault: !readConfig().downloadDir };
}

ipcMain.handle('get-download-dir', () => downloadDirInfo());

ipcMain.handle('pick-download-dir', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Choose where downloaded songs are saved',
    defaultPath: getDownloadDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return null;

  const dir = result.filePaths[0];
  try {
    fs.accessSync(dir, fs.constants.W_OK);
  } catch {
    return { error: "LYRIQ can't write to that folder." };
  }
  writeConfig({ ...readConfig(), downloadDir: dir });
  return downloadDirInfo();
});

ipcMain.handle('reset-download-dir', () => {
  const cfg = readConfig();
  delete cfg.downloadDir;
  writeConfig(cfg);
  return downloadDirInfo();
});

ipcMain.handle('open-download-dir', async () => {
  const dir = getDownloadDir();
  fs.mkdirSync(dir, { recursive: true });
  await shell.openPath(dir);
});

// ---------- song pictures ----------
// Covers are saved as small jpg files here, and the library only stores their address
const coversDir = () => path.join(app.getPath('userData'), 'covers');

// Crops the middle square of an image, shrinks it, returns jpg bytes (or null if unreadable)
function squareJpeg(img, size = 256) {
  if (!img || img.isEmpty()) return null;
  const { width, height } = img.getSize();
  if (!width || !height) return null;
  const side = Math.min(width, height);
  img = img.crop({
    x: Math.floor((width - side) / 2),
    y: Math.floor((height - side) / 2),
    width: side,
    height: side,
  });
  img = img.resize({ width: size, height: size, quality: 'best' });
  return img.toJPEG(85);
}

function saveCoverBuffer(jpgBuffer) {
  fs.mkdirSync(coversDir(), { recursive: true });
  const file = path.join(coversDir(), `cover-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.jpg`);
  fs.writeFileSync(file, jpgBuffer);
  return pathToFileURL(file).href;
}

// Reads the artist + embedded picture of one audio file.
// Returns null if music-metadata isn't installed.
async function readTags(filePath) {
  if (!mm) return null;
  try {
    const meta = await mm.parseFile(filePath, { skipPostHeaders: true });
    let cover = null;
    const pic = mm.selectCover(meta.common.picture);
    if (pic) {
      const jpg = squareJpeg(nativeImage.createFromBuffer(Buffer.from(pic.data)));
      if (jpg) cover = saveCoverBuffer(jpg);
    }
    return { artist: meta.common.artist || '', cover };
  } catch {
    return { artist: '', cover: null }; // unreadable tags: same as "no picture"
  }
}

ipcMain.handle('read-tags', async (event, url) => {
  try {
    const filePath = fileURLToPath(String(url)); // throws if it isn't a file: address
    if (!fs.existsSync(filePath)) return null;
    return await readTags(filePath);
  } catch {
    return null;
  }
});

// Lets the user choose a picture for one song
ipcMain.handle('pick-song-cover', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }],
  });
  if (result.canceled) return null;

  const jpg = squareJpeg(nativeImage.createFromPath(result.filePaths[0]));
  if (!jpg) return { error: "Couldn't read that image." };
  return { url: saveCoverBuffer(jpg) };
});

// Only files inside our own covers folder can be deleted this way
ipcMain.handle('delete-cover', (event, url) => {
  try {
    const p = path.resolve(fileURLToPath(String(url)));
    if (path.dirname(p).toLowerCase() === path.resolve(coversDir()).toLowerCase()) fs.unlinkSync(p);
  } catch {}
});

ipcMain.handle('clear-covers', () => {
  try {
    for (const f of fs.readdirSync(coversDir())) {
      try { fs.unlinkSync(path.join(coversDir(), f)); } catch {}
    }
  } catch {}
});

// ---------- window + tray ----------
const MINIMIZE_TO_TRAY = true; // the minimize button hides the window into the tray
const CLOSE_TO_TRAY = true;    // the X button hides it too (music keeps playing). Quit from the tray menu.

let win = null;
let tray = null;
let isQuitting = false;

// Only one copy of the app at a time: opening it again brings the first one back
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Uses icon.png from the app folder if you add one (a 256x256 png is fine).
// Without it, a purple dot is drawn so the tray always works.
function trayIcon() {
  const file = path.join(__dirname, 'icon.png');
  if (fs.existsSync(file)) {
    const img = nativeImage.createFromPath(file);
    if (!img.isEmpty()) return img.resize({ width: 32, height: 32 });
  }

  const size = 32;
  const buf = Buffer.alloc(size * size * 4); // BGRA pixels, all transparent to start
  const mid = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x - mid, y - mid) <= 14) {
        const i = (y * size + x) * 4;
        buf[i] = 0xff;     // blue
        buf[i + 1] = 0x5c; // green
        buf[i + 2] = 0x7c; // red   (#7c5cff, the default accent)
        buf[i + 3] = 0xff; // alpha
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip('LYRIQ');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show LYRIQ', click: showWindow },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ])
  );
  tray.on('click', showWindow); // left-click the icon to bring the window back
}

function createWindow() {
  win = new BrowserWindow({
    width: 1000,
    height: 700,
    title: 'LYRIQ',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false, // keeps "next song" working while hidden
      // webSecurity: false,   // <- keep this line here if you added it earlier
    },
  });
  win.loadFile('index.html');

  if (MINIMIZE_TO_TRAY) {
    win.on('minimize', (event) => {
      event.preventDefault();
      win.hide();
    });
  }
  win.on('close', (event) => {
    if (CLOSE_TO_TRAY && !isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('session-end', () => { isQuitting = true; }); // Windows shutting down: don't block it
  win.on('closed', () => { win = null; });

  // Without the menu, the DevTools shortcuts disappear, so we add them back
  win.webContents.on('before-input-event', (event, input) => {
    const isF12 = input.key === 'F12';
    const isCtrlShiftI = input.control && input.shift && input.key.toLowerCase() === 'i';
    if (input.type === 'keyDown' && (isF12 || isCtrlShiftI)) {
      win.webContents.toggleDevTools();
    }
  });
}

ipcMain.handle('pick-files', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'] }],
  });
  if (result.canceled) return [];

  const songs = [];
  for (const filePath of result.filePaths) {
    const tags = await readTags(filePath); // null if music-metadata isn't installed
    songs.push({
      name: path.basename(filePath),
      url: pathToFileURL(filePath).href,
      artist: tags ? tags.artist : '',
      cover: tags ? tags.cover : null,
      scanned: !!tags, // false means "look for art again later"
    });
  }
  return songs;
});

const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac']);

// files and folders (folders are searched a few levels deep) -> a list of audio file paths
function collectAudio(paths) {
  const out = [];
  const walk = (p, depth) => {
    if (out.length >= 2000) return;
    let st;
    try { st = fs.statSync(p); } catch { return; }
    if (st.isDirectory()) {
      if (depth > 4) return;
      let names = [];
      try { names = fs.readdirSync(p).sort(); } catch {}
      for (const n of names) walk(path.join(p, n), depth + 1);
    } else if (AUDIO_EXT.has(path.extname(p).toLowerCase())) {
      out.push(p);
    }
  };
  for (const p of paths) walk(String(p), 0);
  return out;
}

// songs dropped onto the window
ipcMain.handle('import-paths', async (event, paths) => {
  if (!Array.isArray(paths)) return [];
  const songs = [];
  for (const filePath of collectAudio(paths.slice(0, 200))) {
    const tags = await readTags(filePath); // null if music-metadata isn't installed
    songs.push({
      name: path.basename(filePath),
      url: pathToFileURL(filePath).href,
      artist: tags ? tags.artist : '',
      cover: tags ? tags.cover : null,
      scanned: !!tags,
    });
  }
  return songs;
});

ipcMain.handle('pick-image', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }],
  });
  if (result.canceled) return null;

  const jpg = squareJpeg(nativeImage.createFromPath(result.filePaths[0]));
  if (!jpg) return null;

  return 'data:image/jpeg;base64,' + jpg.toString('base64');
});

// Lets the Settings popup open/close DevTools
ipcMain.handle('toggle-devtools', (event) => {
  event.sender.toggleDevTools();
});

// ---------- YouTube search + download (yt-dlp) ----------

// Runs yt-dlp and resolves with everything it printed
function runYtdlp(args) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(ytdlpPath, args, {
        windowsHide: true,
        env: {
          ...process.env,
          // so yt-dlp can find deno.exe and ffmpeg.exe in our bin folder
          PATH: binDir + path.delimiter + (process.env.PATH || ''),
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
        },
      });
    } catch (err) {
      reject(err);
      return;
    }

    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString('utf8')));
    child.stderr.on('data', (d) => (err += d.toString('utf8')));
    child.on('error', (e) =>
      reject(new Error(e.code === 'ENOENT' ? 'yt-dlp.exe not found in the bin folder' : e.message))
    );
    child.on('close', (code) => {
      if (code === 0) return resolve(out);
      const lines = err.trim().split('\n').filter(Boolean);
      reject(new Error(lines[lines.length - 1] || `yt-dlp exited with code ${code}`));
    });
  });
}

// Which of the tools are missing?
ipcMain.handle('yt-check', () => {
  return ['yt-dlp.exe', 'ffmpeg.exe', 'ffprobe.exe', 'deno.exe'].filter(
    (f) => !fs.existsSync(path.join(binDir, f))
  );
});

ipcMain.handle('yt-search', async (event, query) => {
  try {
    const q = String(query || '').trim().slice(0, 200);
    if (!q) return { results: [] };

    const out = await runYtdlp([
      '--flat-playlist',
      '--dump-json',
      '--no-warnings',
      `ytsearch8:${q}`, // the "ytsearch8:" prefix also stops the text being read as an option
    ]);

    const results = out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter((j) => j && /^[\w-]{11}$/.test(j.id))
      .map((j) => ({
        id: j.id,
        title: j.title || 'Untitled',
        channel: j.channel || j.uploader || '',
        duration: j.duration || 0,
      }));

    return { results };
  } catch (err) {
    return { error: err.message };
  }
});

// Songs you might like, based on several songs you listened to or downloaded.
// For each one we ask YouTube for its "mix" (similar songs). Songs that show up for several of them rank first.
const mixCache = new Map(); // seed -> { time, value }, so pressing "For you" again is quick

const parseYt = (out) =>
  out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter((j) => j && /^[\w-]{11}$/.test(j.id))
    .map((j) => ({
      id: j.id,
      title: j.title || 'Untitled',
      channel: j.channel || j.uploader || '',
      duration: j.duration || 0,
    }));

// one seed song -> { id: its YouTube id, list: similar videos }
async function similarTo(seed) {
  const { artist, title, query } = guessTrack(seed.name, seed.artist);
  const seedText = (artist && title ? `${artist} ${title}` : query).slice(0, 150);
  let id = /^[\w-]{11}$/.test(String(seed.ytId || '')) ? String(seed.ytId) : '';

  const key = id || seedText;
  const cached = mixCache.get(key);
  if (cached && Date.now() - cached.time < 30 * 60 * 1000) return cached.value;

  if (!id) {
    if (!seedText.trim()) return { id: '', list: [] };
    // songs downloaded before this update have no saved YouTube id: find it by searching
    const first = parseYt(await runYtdlp(['--flat-playlist', '--dump-json', '--no-warnings', `ytsearch1:${seedText}`]));
    if (!first.length) return { id: '', list: [] };
    id = first[0].id;
  }

  let list = [];
  try {
    list = parseYt(
      await runYtdlp([
        '--flat-playlist', '--dump-json', '--no-warnings', '--playlist-end', '30',
        `https://www.youtube.com/watch?v=${id}&list=RD${id}`,
      ])
    );
  } catch {}

  if (list.length < 4 && (artist || seedText)) {
    try {
      list = parseYt(
        await runYtdlp(['--flat-playlist', '--dump-json', '--no-warnings', `ytsearch15:${artist || seedText} songs`])
      );
    } catch {}
  }

  const value = { id, list };
  mixCache.set(key, { time: Date.now(), value });
  return value;
}

ipcMain.handle('yt-suggest', async (event, info) => {
  try {
    const seeds = (Array.isArray(info && info.seeds) ? info.seeds : []).slice(0, 4);
    if (!seeds.length) return { results: [] };
    const exclude = new Set((Array.isArray(info.exclude) ? info.exclude : []).map(String));

    const settled = await Promise.allSettled(seeds.map(similarTo));

    const found = new Map(); // video id -> the video + how many seeds suggested it
    let anyAnswer = false;
    let lastError = '';
    settled.forEach((s, i) => {
      if (s.status !== 'fulfilled') {
        lastError = (s.reason && s.reason.message) || '';
        return;
      }
      anyAnswer = true;
      if (s.value.id) exclude.add(s.value.id); // never suggest the seed itself
      s.value.list.forEach((r, rank) => {
        if (r.duration && (r.duration < 45 || r.duration > 600)) return; // song-sized videos only
        const f = found.get(r.id);
        if (f) {
          f.hits++;
          f.best = Math.min(f.best, rank);
        } else {
          found.set(r.id, { ...r, hits: 1, best: rank, because: String(seeds[i].label || '').slice(0, 80) });
        }
      });
    });
    if (!anyAnswer) return { error: lastError || 'YouTube did not answer' };

    const results = [...found.values()]
      .filter((r) => !exclude.has(r.id))
      .sort((x, y) => y.hits - x.hits || x.best - y.best)
      .slice(0, 20)
      .map(({ id, title, channel, duration, because }) => ({ id, title, channel, duration, because }));
    return { results };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('yt-download', async (event, id) => {
  try {
    if (!/^[\w-]{11}$/.test(String(id))) return { error: 'Invalid video id' };

    const dir = getDownloadDir(); // the folder chosen in Settings (or Music\LYRIQ)
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      return { error: `Can't use the download folder: ${dir}` };
    }

    const out = await runYtdlp([
      '-x',
      '--audio-format', 'mp3',
      '--audio-quality', '0',
      '--embed-thumbnail',            // puts the video thumbnail inside the mp3 as its picture
      '--convert-thumbnails', 'jpg',  // (thumbnails come as webp, mp3 needs jpg)
      '--embed-metadata',             // title / artist tags
      '--no-playlist',
      '--windows-filenames',
      '--no-simulate',
      '--ffmpeg-location', binDir,
      '-o', path.join(dir, '%(title)s.%(ext)s'),
      '--print', 'after_move:filepath',
      `https://www.youtube.com/watch?v=${id}`,
    ]);

    const lines = out.trim().split('\n').map((l) => l.trim()).filter(Boolean);
    const filePath = lines[lines.length - 1];
    if (!filePath || !fs.existsSync(filePath)) {
      return { error: 'Download finished but the file was not found' };
    }

    const tags = await readTags(filePath); // picks the embedded thumbnail back out
    return {
      name: path.basename(filePath, path.extname(filePath)),
      ytId: id,
      url: pathToFileURL(filePath).href,
      artist: tags ? tags.artist : '',
      cover: tags ? tags.cover : null,
      scanned: !!tags,
    };
  } catch (err) {
    return { error: err.message };
  }
});

// ---------- lyrics ----------
// One small json file per song in userData\lyrics:
//   { text, source: 'lrclib' | 'manual' }   lyrics we have
//   { none: true }                          we looked online and found nothing (so we don't keep asking)
const lyricsDir = () => path.join(app.getPath('userData'), 'lyrics');
const lyricsFile = (url) =>
  path.join(lyricsDir(), crypto.createHash('sha1').update(String(url)).digest('hex') + '.json');

function readLyrics(url) {
  try {
    return JSON.parse(fs.readFileSync(lyricsFile(url), 'utf8'));
  } catch {
    return null;
  }
}
function writeLyrics(url, record) {
  fs.mkdirSync(lyricsDir(), { recursive: true });
  fs.writeFileSync(lyricsFile(url), JSON.stringify(record));
}

ipcMain.handle('lyrics-get', (event, url) => readLyrics(url));

// Saves lyrics the user typed. Empty text = "no lyrics" (and they won't be searched for again by themselves)
ipcMain.handle('lyrics-save', (event, url, text) => {
  try {
    const t = String(text || '').replace(/\r\n/g, '\n').trim().slice(0, 100000);
    const rec = t ? { text: t, source: 'manual' } : { none: true };
    writeLyrics(url, rec);
    return rec;
  } catch {
    return { error: "Couldn't save the lyrics." };
  }
});

ipcMain.handle('lyrics-delete', (event, url) => {
  try { fs.unlinkSync(lyricsFile(url)); } catch {}
});

ipcMain.handle('clear-lyrics', () => {
  try {
    for (const f of fs.readdirSync(lyricsDir())) {
      try { fs.unlinkSync(path.join(lyricsDir(), f)); } catch {}
    }
  } catch {}
});

// ----- searching lrclib.net (free, no account needed) -----
const LRCLIB = 'https://lrclib.net/api';

// "Artist - Song (Official Video).mp3"  ->  { artist, title, query }
function guessTrack(name, artistTag) {
  let s = String(name || '').replace(/\.(mp3|wav|ogg|flac|m4a|aac)$/i, '').replace(/_/g, ' ');
  // drop things like (Official Video), [Lyrics], (feat. X), (Remastered 2011)
  s = s.replace(/[(\[{][^)\]}]*(official|lyric|audio|video|visuali[sz]er|\bhd\b|\bhq\b|4k|remaster|feat\.?|ft\.?|explicit)[^)\]}]*[)\]}]/gi, ' ');
  s = s.replace(/\b(official (music )?video|official audio|lyric video|lyrics|hd|hq|4k)\b/gi, ' '); // same words without brackets
  s = s.replace(/\s*\|.*$/, '');          // "Song | Channel name"
  s = s.replace(/\s+/g, ' ').trim();

  let artist = String(artistTag || '').replace(/\s*-\s*Topic$/i, '').trim();
  let title = s;
  const m = s.match(/^(.+?)\s+[-\u2013\u2014]\s+(.+)$/);
  if (m) {                                  // the file name says "Artist - Title": trust that
    artist = m[1].trim();
    title = m[2].trim();
  }
  return { artist, title, query: s };
}

// Asks lrclib. Returns the json, or null when it says "not found". Throws if it can't be reached.
async function lrclib(pathAndQuery) {
  const res = await fetch(LRCLIB + pathAndQuery, {
    headers: { 'User-Agent': 'LYRIQ/1.1.0 (desktop music player)' },
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// Best result: time-synced lyrics first, and a song length close to ours
function pickLyrics(results, duration) {
  let best = null;
  let bestScore = -Infinity;
  for (const r of results) {
    if (!r || r.instrumental) continue;
    if (!r.syncedLyrics && !r.plainLyrics) continue;
    let score = 0;
    if (r.syncedLyrics) score += 10;
    if (duration > 0 && r.duration > 0) {
      const diff = Math.abs(r.duration - duration);
      if (diff <= 2) score += 20;
      else if (diff <= 5) score += 10;
      else if (diff > 15) score -= 15;
    }
    if (score > bestScore) {
      best = r;
      bestScore = score;
    }
  }
  return best;
}

ipcMain.handle('lyrics-fetch', async (event, info) => {
  try {
    const url = String((info && info.url) || '');
    if (!url) return { error: 'No song selected.' };
    const duration = Number(info.duration) > 0 ? Math.round(Number(info.duration)) : 0;
    const { artist, title, query } = guessTrack(info.name, info.artist);
    if (!title) return { notFound: true };

    let found = null;

    // 1) exact lookup when we know both the artist and the title
    if (artist && title) {
      const q = new URLSearchParams({ artist_name: artist, track_name: title });
      if (duration) q.set('duration', String(duration));
      const hit = await lrclib('/get?' + q);
      if (hit && !hit.instrumental && (hit.syncedLyrics || hit.plainLyrics)) found = hit;
    }

    // 2) searches
    const searches = [...new Set([artist && title ? `${artist} ${title}` : '', query].filter(Boolean))];
    for (const text of searches) {
      if (found) break;
      const list = await lrclib('/search?' + new URLSearchParams({ q: text }));
      found = pickLyrics(Array.isArray(list) ? list : [], duration);
    }

    if (!found) {
      const old = readLyrics(url);
      if (!old || !old.text) writeLyrics(url, { none: true }); // never replaces lyrics we already have
      return { notFound: true };
    }

    const rec = { text: String(found.syncedLyrics || found.plainLyrics).trim(), source: 'lrclib' };
    writeLyrics(url, rec);
    return rec;
  } catch {
    return { error: "Couldn't reach the lyrics service. Check your internet connection." };
  }
});

// ---------- background picture / video ----------
const BG_FILE = /^background-\d+\.(jpg|mp4|webm)$/;

// deletes old backgrounds (a file that is still playing can't be deleted yet, it goes next time)
function clearBackgrounds(keep) {
  const dir = app.getPath('userData');
  for (const f of fs.readdirSync(dir)) {
    if (BG_FILE.test(f) && f !== keep) {
      try { fs.unlinkSync(path.join(dir, f)); } catch {}
    }
  }
}

ipcMain.handle('pick-background', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [
      { name: 'Pictures and videos', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'mp4', 'webm'] },
    ],
  });
  if (result.canceled) return null;

  const src = result.filePaths[0];
  const ext = path.extname(src).toLowerCase();
  const dir = app.getPath('userData');
  const stamp = Date.now();

  // ----- video: copied as it is -----
  if (ext === '.mp4' || ext === '.webm') {
    if (fs.statSync(src).size > 500 * 1024 * 1024) {
      return { error: 'That video is over 500 MB. Pick a smaller one.' };
    }
    const name = `background-${stamp}${ext}`;
    await fs.promises.copyFile(src, path.join(dir, name));
    clearBackgrounds(name);
    return { url: pathToFileURL(path.join(dir, name)).href, type: 'video' };
  }

  // ----- picture: shrunk if huge, saved as jpg -----
  let img = nativeImage.createFromPath(src);
  if (img.isEmpty()) return { error: "Couldn't read that image." };
  if (img.getSize().width > 2560) img = img.resize({ width: 2560, quality: 'best' });

  const name = `background-${stamp}.jpg`;
  fs.writeFileSync(path.join(dir, name), img.toJPEG(88));
  clearBackgrounds(name);
  return { url: pathToFileURL(path.join(dir, name)).href, type: 'image' };
});

ipcMain.handle('remove-background', () => {
  clearBackgrounds();
});

app.on('second-instance', showWindow); // you opened the app again: show the one that's running

app.whenReady().then(() => {
  if (!gotLock) return; // another copy is already running
  Menu.setApplicationMenu(null); // removes File / Edit / View / Window
  createWindow();
  createTray();
});

app.on('before-quit', () => {
  isQuitting = true; // lets the window really close this time
});
app.on('window-all-closed', () => app.quit());