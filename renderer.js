const player = document.getElementById('player');
const nowLabel = document.getElementById('now');
const nowArtEl = document.getElementById('now-art');
const listEl = document.getElementById('list');
const searchEl = document.getElementById('search');
const playlistsEl = document.getElementById('playlists');
const sidebar = document.getElementById('sidebar');
const titleEl = document.getElementById('view-title');
const subEl = document.getElementById('view-sub');
const coverEl = document.getElementById('cover');
const coverRemoveBtn = document.getElementById('cover-remove');
const menuEl = document.getElementById('menu');
const toastEl = document.getElementById('toast');
const playBtn = document.getElementById('play');
const seek = document.getElementById('seek');
const volume = document.getElementById('volume');
const curEl = document.getElementById('cur');
const durEl = document.getElementById('dur');
const shuffleBtn = document.getElementById('shuffle');
const repeatBtn = document.getElementById('repeat');

// ---------- saving / loading ----------
const LIB_KEY = 'lyriq-library';
const PL_KEY = 'lyriq-playlists';

function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) || [];
  } catch {
    return [];
  }
}
// Returns true if saved, false if it failed (e.g. storage full)
function save(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch (err) {
    console.error('Could not save:', err);
    return false;
  }
}
const saveLibrary = () => save(LIB_KEY, library);
const savePlaylists = () => save(PL_KEY, playlists);

// ---------- state ----------
let library = load(LIB_KEY);      // [{ name, url, artist?, cover?, scanned? }]
let playlists = load(PL_KEY);     // [{ id, name, urls: [], cover? }]

let viewId = 'library';   // the list you are LOOKING at
let queueId = 'library';  // the list playback FOLLOWS
let currentUrl = null;    // the song that's playing
let editingId = null;     // playlist whose name is being edited
let editingSongUrl = null; // song whose name is being edited
let dragging = false;     // true while you're holding the seek bar
let searchQuery = '';     // what's typed in the search box
let dragSongUrl = null;   // the song row you are dragging right now

// ---------- shuffle / repeat ----------
const MODE_KEY = 'lyriq-playmode';
let shuffleOn = false;
let repeatMode = 'off';   // 'off' | 'all' | 'one'
let playedUrls = [];      // songs already played, used by shuffle and by Previous

try {
  const m = JSON.parse(localStorage.getItem(MODE_KEY));
  if (m) {
    shuffleOn = !!m.shuffleOn;
    if (['off', 'all', 'one'].includes(m.repeatMode)) repeatMode = m.repeatMode;
  }
} catch {}

function saveMode() {
  try {
    localStorage.setItem(MODE_KEY, JSON.stringify({ shuffleOn, repeatMode }));
  } catch (err) {
    console.error('Could not save play mode:', err);
  }
}

function updateModeButtons() {
  shuffleBtn.classList.toggle('active', shuffleOn);
  shuffleBtn.title = 'Shuffle: ' + (shuffleOn ? 'on' : 'off');
  repeatBtn.classList.toggle('active', repeatMode !== 'off');
  repeatBtn.dataset.mode = repeatMode;
  repeatBtn.title = 'Repeat: ' + repeatMode;
}

shuffleBtn.addEventListener('click', () => {
  shuffleOn = !shuffleOn;
  playedUrls = [];
  saveMode();
  updateModeButtons();
});

repeatBtn.addEventListener('click', () => {
  repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off';
  saveMode();
  updateModeButtons();
});

updateModeButtons();

// ---------- helpers ----------
function getSongs(id) {
  if (id === 'library') return library;
  const pl = playlists.find((p) => p.id === id);
  if (!pl) return [];
  return pl.urls.map((u) => library.find((s) => s.url === u)).filter(Boolean);
}

function viewName(id) {
  if (id === 'library') return 'All songs';
  const pl = playlists.find((p) => p.id === id);
  return pl ? pl.name : '';
}

// "file:///D:/Music/My%20Song.mp3" -> "My Song.mp3"
function fileNameFromUrl(url) {
  try {
    return decodeURIComponent(url.split('/').pop());
  } catch {
    return url;
  }
}

let toastTimer;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

// Keeps only songs whose name or artist contains every typed word
function filterSongs(songs) {
  const words = searchQuery.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return songs;
  return songs.filter((s) => {
    const hay = (s.name + ' ' + (s.artist || '')).toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// Shows the playing song's picture in the bottom bar
function updateNowArt() {
  const song = library.find((s) => s.url === currentUrl);
  if (song && song.cover) {
    nowArtEl.style.backgroundImage = `url("${song.cover}")`;
    nowArtEl.textContent = '';
    nowArtEl.classList.add('has-art');
  } else {
    nowArtEl.style.backgroundImage = '';
    nowArtEl.textContent = '♪';
    nowArtEl.classList.remove('has-art');
  }
}

// ---------- songs: rename ----------
function renameSong(url, newName) {
  const song = library.find((s) => s.url === url);
  if (!song) return;
  // empty box = go back to the original file name
  song.name = newName.trim() || fileNameFromUrl(url);
  saveLibrary();
  if (url === currentUrl) nowLabel.textContent = song.name;
}

// ---------- songs: pictures ----------
async function changeSongCover(url) {
  const song = library.find((s) => s.url === url);
  if (!song) return;

  const res = await window.api.pickSongCover();
  if (!res) return; // cancelled
  if (res.error) {
    toast(res.error);
    return;
  }

  const old = song.cover;
  song.cover = res.url;
  song.scanned = true;
  saveLibrary();
  if (old) window.api.deleteCover(old);
  updateNowArt();
  render();
}

// ---------- playlists: create / delete / add / remove ----------
function createPlaylist(urls = []) {
  const pl = { id: 'p' + Date.now(), name: `Playlist ${playlists.length + 1}`, urls };
  playlists.push(pl);
  savePlaylists();
  return pl;
}

function deletePlaylist(id) {
  playlists = playlists.filter((p) => p.id !== id);
  savePlaylists();
  if (viewId === id) viewId = 'library';
  if (queueId === id) queueId = 'library'; // the song keeps playing
  render();
}

function addToPlaylist(plId, url) {
  const pl = playlists.find((p) => p.id === plId);
  if (!pl) return;
  if (pl.urls.includes(url)) {
    toast(`Already in "${pl.name}"`);
    return;
  }
  pl.urls.push(url);
  savePlaylists();
  toast(`Added to "${pl.name}"`);
  render();
}

function removeFromPlaylist(plId, url) {
  const pl = playlists.find((p) => p.id === plId);
  if (!pl) return;
  pl.urls = pl.urls.filter((u) => u !== url);
  savePlaylists();
  render();
}

function removeFromLibrary(url) {
  const gone = library.find((s) => s.url === url);
  if (gone && gone.cover) window.api.deleteCover(gone.cover); // its picture file isn't needed any more

  window.api.deleteLyrics(url); // its lyrics file isn't needed any more
  forgetListens(url);           // and its listening history
  library = library.filter((s) => s.url !== url);
  playlists.forEach((p) => (p.urls = p.urls.filter((u) => u !== url)));
  saveLibrary();
  savePlaylists();
  if (url === currentUrl) stopPlayback();
  render();
}

// ---------- playlists: pictures ----------
async function changeCover(plId) {
  const img = await window.api.pickImage(); // main.js crops + shrinks it
  if (!img) return;                         // cancelled or not an image
  const pl = playlists.find((p) => p.id === plId);
  if (!pl) return;

  const old = pl.cover;
  pl.cover = img;
  if (!savePlaylists()) {
    pl.cover = old; // storage full: undo
    toast("Couldn't save the picture (storage full)");
    return;
  }
  render();
}

function removeCover(plId) {
  const pl = playlists.find((p) => p.id === plId);
  if (!pl) return;
  delete pl.cover;
  savePlaylists();
  render();
}

// click the big picture / the "Remove picture" link in the header
coverEl.addEventListener('click', () => {
  if (viewId !== 'library') changeCover(viewId);
});
coverRemoveBtn.addEventListener('click', () => {
  if (viewId !== 'library') removeCover(viewId);
});

// ---------- drawing the sidebar ----------
function addPlaylistRow(id, name, count, editable) {
  const li = document.createElement('li');
  li.className = 'pl' + (id === viewId ? ' active' : '') + (editable ? ' has-actions' : '');
  li.addEventListener('click', () => {
    viewId = id;
    searchQuery = '';       // a new list starts with a clear search box
    searchEl.value = '';
    render();
  });

  // drop a song on a playlist to add it
  if (editable) {
    li.addEventListener('dragover', (e) => {
      if (!dragSongUrl) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      li.classList.add('drop');
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop'));
    li.addEventListener('drop', (e) => {
      if (!dragSongUrl) return;
      e.preventDefault();
      e.stopPropagation();
      li.classList.remove('drop');
      const url = dragSongUrl;
      dragSongUrl = null;
      addToPlaylist(id, url);
    });
  }

  // The small square: the playlist's picture if it has one, else a symbol
  const icon = document.createElement('span');
  icon.className = 'pl-icon';
  const pl = playlists.find((p) => p.id === id);
  if (pl && pl.cover) icon.style.backgroundImage = `url(${pl.cover})`;
  else icon.textContent = id === 'library' ? '♫' : '♪';

  // Rename mode: show a text box instead of the name
  if (id === editingId) {
    const input = document.createElement('input');
    input.className = 'pl-input';
    input.value = name;
    input.maxLength = 40;
    input.addEventListener('click', (e) => e.stopPropagation());

    const finish = (commit) => {
      if (editingId !== id) return; // already finished
      editingId = null;
      const text = input.value.trim();
      if (commit && text) {
        playlists.find((p) => p.id === id).name = text;
        savePlaylists();
      }
      render();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));

    li.append(icon, input);
    playlistsEl.appendChild(li);
    setTimeout(() => {
      input.focus();
      input.select();
    });
    return;
  }

  const nameEl = document.createElement('span');
  nameEl.className = 'pl-name';
  nameEl.textContent = name;

  const countEl = document.createElement('span');
  countEl.className = 'pl-count';
  countEl.textContent = count;

  li.append(icon, nameEl, countEl);

  if (editable) {
    const actions = document.createElement('div');
    actions.className = 'pl-actions';

    const rename = document.createElement('button');
    rename.textContent = '✎';
    rename.title = 'Rename';
    rename.addEventListener('click', (e) => {
      e.stopPropagation();
      editingId = id;
      renderSidebar();
    });

    const pic = document.createElement('button');
    pic.textContent = '🖼';
    pic.title = 'Change picture';
    pic.addEventListener('click', (e) => {
      e.stopPropagation();
      changeCover(id);
    });

    const del = document.createElement('button');
    del.textContent = '🗑';
    del.title = 'Delete playlist';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      deletePlaylist(id);
    });

    actions.append(rename, pic, del);
    li.appendChild(actions);
  }

  playlistsEl.appendChild(li);
}

function renderSidebar() {
  playlistsEl.innerHTML = '';
  addPlaylistRow('library', 'All songs', library.length, false);
  playlists.forEach((p) => addPlaylistRow(p.id, p.name, getSongs(p.id).length, true));
}

// ---------- drawing the header + song list ----------
function renderHeader(songs) {
  titleEl.textContent = viewName(viewId);
  subEl.textContent = songs.length + (songs.length === 1 ? ' song' : ' songs');

  const pl = viewId === 'library' ? null : playlists.find((p) => p.id === viewId);
  coverEl.style.display = pl ? 'block' : 'none';
  coverRemoveBtn.style.display = pl && pl.cover ? 'inline' : 'none';
  if (pl) {
    coverEl.style.backgroundImage = pl.cover ? `url(${pl.cover})` : 'none';
    coverEl.classList.toggle('empty', !pl.cover);
  }
}

function renderList() {
  const all = getSongs(viewId);
  const songs = filterSongs(all);
  renderHeader(all);
  if (searchQuery.trim()) subEl.textContent = `${songs.length} of ${all.length} songs`;
  listEl.innerHTML = '';

  if (songs.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    if (all.length > 0) {
      li.textContent = `No songs match "${searchQuery.trim()}".`;
    } else {
      li.textContent =
        viewId === 'library'
          ? 'Nothing here yet. Click "+ Import songs" to add music from your PC.'
          : 'This playlist is empty. Click + next to any song in "All songs" to add it, or import songs while viewing this playlist.';
    }
    listEl.appendChild(li);
    return;
  }

  songs.forEach((song) => {
    const li = document.createElement('li');

    // Rename mode: show a text box instead of the song name
    if (song.url === editingSongUrl) {
      const input = document.createElement('input');
      input.className = 'song-input';
      input.value = song.name;
      input.maxLength = 120;
      input.addEventListener('click', (e) => e.stopPropagation());

      const finish = (commit) => {
        if (editingSongUrl !== song.url) return; // already finished
        editingSongUrl = null;
        if (commit) renameSong(song.url, input.value);
        render();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      });
      input.addEventListener('blur', () => finish(true));

      li.appendChild(input);
      listEl.appendChild(li);
      setTimeout(() => {
        input.focus();
        input.select();
      });
      return; // skip the normal row below
    }

    if (song.url === currentUrl && viewId === queueId) li.classList.add('playing');
    li.addEventListener('click', () => playSong(song.url, viewId));

    // drag this row: onto a playlist to add it, or up/down this list to change the order
    li.draggable = true;
    li.addEventListener('dragstart', (e) => {
      dragSongUrl = song.url;
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', song.name);
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => {
      dragSongUrl = null;
      li.classList.remove('dragging');
      listEl.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    });
    const droppedBelow = (e) => e.clientY > li.getBoundingClientRect().top + li.offsetHeight / 2;
    li.addEventListener('dragover', (e) => {
      if (!dragSongUrl || dragSongUrl === song.url || searchQuery.trim()) return; // can't reorder while searching
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const below = droppedBelow(e);
      li.classList.toggle('drop-before', !below);
      li.classList.toggle('drop-after', below);
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop-before', 'drop-after'));
    li.addEventListener('drop', (e) => {
      if (!dragSongUrl || dragSongUrl === song.url || searchQuery.trim()) return;
      e.preventDefault();
      e.stopPropagation();
      const url = dragSongUrl;
      dragSongUrl = null;
      moveSong(url, song.url, droppedBelow(e));
    });

    // the song's picture (rows without one keep the ♪ square)
    if (song.cover) {
      li.classList.add('has-art');
      const art = document.createElement('span');
      art.className = 'song-art';
      art.style.backgroundImage = `url("${song.cover}")`;
      li.appendChild(art);
    }

    const text = document.createElement('div');
    text.className = 'song-text';
    const name = document.createElement('span');
    name.className = 'song-name';
    name.textContent = song.name;
    text.appendChild(name);
    if (song.artist) {
      const artist = document.createElement('span');
      artist.className = 'song-artist';
      artist.textContent = song.artist;
      text.appendChild(artist);
    }

    const actions = document.createElement('div');
    actions.className = 'row-actions';

    const rename = document.createElement('button');
    rename.className = 'act';
    rename.textContent = '✎';
    rename.title = 'Rename song';
    rename.addEventListener('click', (e) => {
      e.stopPropagation();
      editingSongUrl = song.url;
      renderList();
    });

    const pic = document.createElement('button');
    pic.className = 'act';
    pic.textContent = '🖼';
    pic.title = 'Change song picture';
    pic.addEventListener('click', (e) => {
      e.stopPropagation();
      changeSongCover(song.url);
    });

    const add = document.createElement('button');
    add.className = 'act';
    add.textContent = '+';
    add.title = 'Add to playlist';
    add.addEventListener('click', (e) => {
      e.stopPropagation();
      openMenu(song.url, add);
    });

    const del = document.createElement('button');
    del.className = 'act danger';
    del.textContent = '✕';
    del.title = viewId === 'library' ? 'Remove from library' : 'Remove from this playlist';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      if (viewId === 'library') removeFromLibrary(song.url);
      else removeFromPlaylist(viewId, song.url);
    });

    actions.append(rename, pic, add, del);
    li.append(text, actions);
    listEl.appendChild(li);
  });
}

// Moves a song next to another one in the list you are looking at
function moveSong(url, targetUrl, after) {
  const pl = viewId === 'library' ? null : playlists.find((p) => p.id === viewId);
  const arr = pl ? pl.urls : library;
  const get = pl ? (x) => x : (x) => x.url;

  const from = arr.findIndex((x) => get(x) === url);
  if (from === -1) return;
  const [item] = arr.splice(from, 1);
  const to = arr.findIndex((x) => get(x) === targetUrl);
  if (to === -1) {
    arr.splice(from, 0, item); // target not found: put it back
    return;
  }
  arr.splice(after ? to + 1 : to, 0, item);
  if (pl) savePlaylists();
  else saveLibrary();
  render();
}

function render() {
  renderSidebar();
  renderList();
}

// ---------- "add to playlist" popup menu ----------
function closeMenu() {
  menuEl.style.display = 'none';
}

function openMenu(url, anchor) {
  menuEl.innerHTML = '';

  playlists.forEach((pl) => {
    const item = document.createElement('div');
    item.className = 'menu-item';
    item.textContent = pl.name + (pl.urls.includes(url) ? '  ✓' : '');
    item.addEventListener('click', () => addToPlaylist(pl.id, url));
    menuEl.appendChild(item);
  });

  if (playlists.length) {
    const sep = document.createElement('div');
    sep.className = 'menu-sep';
    menuEl.appendChild(sep);
  }

  const create = document.createElement('div');
  create.className = 'menu-item';
  create.textContent = '+ New playlist';
  create.addEventListener('click', () => {
    const pl = createPlaylist([url]);
    toast(`Created "${pl.name}"`);
    render();
  });
  menuEl.appendChild(create);

  menuEl.style.display = 'block';
  const r = anchor.getBoundingClientRect();
  const w = menuEl.offsetWidth;
  const h = menuEl.offsetHeight;
  menuEl.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
  menuEl.style.top = (r.bottom + h + 8 > window.innerHeight ? r.top - h - 4 : r.bottom + 4) + 'px';
}

document.addEventListener('click', closeMenu);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
});
listEl.addEventListener('scroll', closeMenu);

// ---------- sidebar buttons ----------
document.getElementById('pl-toggle').addEventListener('click', () => {
  sidebar.classList.toggle('open');
});

const newPlaylistBtn = document.getElementById('new-playlist');
newPlaylistBtn.addEventListener('dragover', (e) => {
  if (!dragSongUrl) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  newPlaylistBtn.classList.add('drop');
});
newPlaylistBtn.addEventListener('dragleave', () => newPlaylistBtn.classList.remove('drop'));
newPlaylistBtn.addEventListener('drop', (e) => {
  if (!dragSongUrl) return;
  e.preventDefault();
  newPlaylistBtn.classList.remove('drop');
  const url = dragSongUrl;
  dragSongUrl = null;
  const pl = createPlaylist([url]);
  toast(`Created "${pl.name}"`);
  render();
});

document.getElementById('new-playlist').addEventListener('click', () => {
  const pl = createPlaylist();
  viewId = pl.id;
  editingId = pl.id;
  sidebar.classList.add('open');
  render();
});

// ---------- playback ----------
function playSong(url, fromId, isBack = false) {
  const song = library.find((s) => s.url === url);
  if (!song) return;

  // Remember what was playing so shuffle doesn't repeat it and Previous can go back
  if (fromId !== queueId) playedUrls = [];
  else if (!isBack && currentUrl && currentUrl !== url) playedUrls.push(currentUrl);

  queueId = fromId;
  currentUrl = url;
  player.src = song.url;
  nowLabel.textContent = song.name;
  updateNowArt();
  loadLyrics(song);
  ensureAudio(); // from eq.js
  player.play().catch(() => {});
  render();
}

// Picks a random song that hasn't been played yet
function pickShuffle(songs) {
  let pool = songs.filter((s) => s.url !== currentUrl && !playedUrls.includes(s.url));
  if (!pool.length && repeatMode === 'all') {
    playedUrls = []; // everything has played: start a fresh round
    pool = songs.filter((s) => s.url !== currentUrl);
  }
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

// dir = 1 (next) or -1 (previous). auto = true when the song ended by itself.
function step(dir, auto = false) {
  const songs = getSongs(queueId);
  const i = songs.findIndex((s) => s.url === currentUrl);
  if (i === -1) return;

  // Repeat one: the song finished, so play it again
  if (auto && repeatMode === 'one') {
    player.currentTime = 0;
    player.play().catch(() => {});
    return;
  }

  // ----- previous -----
  if (dir < 0) {
    if (player.currentTime > 3) {      // more than 3s in: just restart the song
      player.currentTime = 0;
      return;
    }
    let target = null;
    if (shuffleOn) {
      while (playedUrls.length && !target) {
        const url = playedUrls.pop();
        target = songs.find((s) => s.url === url) || null;
      }
    } else {
      target = songs[i - 1] || (repeatMode === 'all' ? songs[songs.length - 1] : null);
    }
    if (target) playSong(target.url, queueId, true);
    else player.currentTime = 0;
    return;
  }

  // ----- next -----
  let target = shuffleOn
    ? pickShuffle(songs)
    : songs[i + 1] || (repeatMode === 'all' ? songs[0] : null);

  if (!target && repeatMode === 'all') target = songs[i]; // one-song list: replay it
  if (target) playSong(target.url, queueId);
  // otherwise: end of the list with repeat off, so playback just stops
}

function stopPlayback() {
  currentUrl = null;
  updateNowArt();
  clearLyricsView();
  player.pause();
  player.removeAttribute('src');
  player.load();
  nowLabel.textContent = 'Nothing loaded';
  curEl.textContent = '0:00';
  durEl.textContent = '0:00';
  seek.value = 0;
  setFill(seek, 0);
}

// Adds songs to "All songs" (and to the playlist you're viewing)
function addSongsToLibrary(songs) {
  songs.forEach((s) => {
    if (!library.some((x) => x.url === s.url)) library.push(s);
  });
  saveLibrary();

  if (viewId !== 'library') {
    const pl = playlists.find((x) => x.id === viewId);
    if (pl) {
      songs.forEach((s) => {
        if (!pl.urls.includes(s.url)) pl.urls.push(s.url);
      });
      savePlaylists();
    }
  }
}

document.getElementById('import').addEventListener('click', async () => {
  const picked = await window.api.pickFiles();
  if (picked.length === 0) return;

  addSongsToLibrary(picked);

  if (currentUrl === null) playSong(picked[0].url, viewId);
  else render();
});

document.getElementById('next').addEventListener('click', () => step(1));
document.getElementById('prev').addEventListener('click', () => step(-1));
player.addEventListener('ended', () => step(1, true));

player.addEventListener('error', () => {
  if (!currentUrl) return;
  const s = library.find((x) => x.url === currentUrl);
  if (s) nowLabel.textContent = `Can't play (file missing?): ${s.name}`;
});

// ---------- time + sliders ----------
function formatTime(sec) {
  if (!isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function setFill(slider, percent) {
  slider.style.setProperty('--progress', percent + '%');
}

function updateProgress() {
  if (dragging || !player.duration) return;
  const fraction = player.currentTime / player.duration;
  seek.value = fraction * 1000;
  setFill(seek, fraction * 100);
  curEl.textContent = formatTime(player.currentTime);
}

let raf;
function loop() {
  updateProgress();
  raf = requestAnimationFrame(loop);
}

player.addEventListener('play', () => {
  playBtn.textContent = '⏸';
  cancelAnimationFrame(raf);
  loop();
});
player.addEventListener('pause', () => {
  playBtn.textContent = '▶';
  cancelAnimationFrame(raf);
});
player.addEventListener('loadedmetadata', () => {
  durEl.textContent = formatTime(player.duration);
  updateProgress();
});

seek.addEventListener('pointerdown', () => (dragging = true));
seek.addEventListener('input', () => {
  const fraction = seek.value / 1000;
  setFill(seek, fraction * 100);
  curEl.textContent = formatTime(fraction * (player.duration || 0));
});
seek.addEventListener('change', () => {
  if (player.duration) player.currentTime = (seek.value / 1000) * player.duration;
  dragging = false;
});

playBtn.addEventListener('click', () => {
  if (currentUrl === null) return;
  if (player.paused) player.play();
  else player.pause();
});

volume.addEventListener('input', () => {
  player.volume = volume.value / 100;
  setFill(volume, volume.value);
});
setFill(volume, 100);

// ---------- YouTube search + download ----------
const ytOverlay = document.getElementById('yt-overlay');
const ytInput = document.getElementById('yt-input');
const ytGo = document.getElementById('yt-go');
const ytStatus = document.getElementById('yt-status');
const ytResults = document.getElementById('yt-results');            // search results
const ytResultsSec = document.getElementById('yt-results-sec');     // the "Search results" section (hidden until you search)
const ytSuggested = document.getElementById('yt-suggested');        // suggestions
const ytSuggestStatus = document.getElementById('yt-suggest-status');

async function openYt() {
  ytOverlay.classList.add('open');
  ytInput.focus();

  const missing = await window.api.ytCheck();
  if (missing.length) {
    ytStatus.textContent = 'Missing in the bin folder: ' + missing.join(', ');
    ytGo.disabled = true;
  } else {
    ytGo.disabled = false;
    // Suggestions are normally already waiting (see the background loading at the bottom of this section).
    // Load them now only if there are none yet, or they are old.
    const stale = Date.now() - lastSuggestAt > SUGGEST_REFRESH_MS;
    if (!ytSuggested.children.length || stale) loadSuggestions();
  }
}

function closeYt() {
  ytOverlay.classList.remove('open');
}

async function searchYt() {
  const q = ytInput.value.trim();
  if (!q || ytGo.disabled) return;

  ytGo.disabled = true;
  ytStatus.textContent = 'Searching…';
  ytResults.innerHTML = '';
  ytResultsSec.style.display = 'block';

  const res = await window.api.ytSearch(q);
  ytGo.disabled = false;

  if (res.error) {
    ytStatus.textContent = 'Search failed: ' + res.error;
    return;
  }
  ytStatus.textContent = res.results.length ? '' : 'No results.';
  res.results.forEach((v) => addYtRow(v, false));
}

function addYtRow(v, suggested = false) {
  const li = document.createElement('li');
  li.className = 'yt-row';

  const img = document.createElement('img');
  img.src = `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`;
  img.alt = '';

  const text = document.createElement('div');
  text.className = 'yt-text';
  const title = document.createElement('div');
  title.className = 'yt-title';
  title.textContent = v.title;
  const sub = document.createElement('div');
  sub.className = 'yt-sub';
  sub.textContent = [v.channel, v.duration ? formatTime(v.duration) : '', v.because ? `Like "${v.because}"` : '']
    .filter(Boolean)
    .join(' · ');
  text.append(title, sub);

  const btn = document.createElement('button');
  btn.className = 'ghost yt-dl';
  btn.textContent = 'Download';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Downloading…';
    const res = await window.api.ytDownload(v.id);

    if (res.error) {
      btn.disabled = false;
      btn.textContent = 'Retry';
      ytStatus.textContent = 'Download failed: ' + res.error;
      return;
    }

    addSongsToLibrary([res]);
    render();
    btn.textContent = '✓ Added';
    ytStatus.textContent = '';
    toast(`Added "${res.name}"`);
  });

  if (suggested) {
    // "not interested": this song is never suggested again
    const no = document.createElement('button');
    no.className = 'act';
    no.textContent = '\u2715';
    no.title = 'Not interested';
    no.addEventListener('click', () => {
      dismissed = [...dismissed, v.id].slice(-500);
      try { localStorage.setItem(DISMISS_KEY, JSON.stringify(dismissed)); } catch {}
      li.remove();
    });
    no.className = 'act danger';
    li.append(img, text, btn, no); // Download first, the small "not interested" ✕ at the far right
  } else {
    li.append(img, text, btn);
  }
  (suggested ? ytSuggested : ytResults).appendChild(li);
}

document.getElementById('yt-open').addEventListener('click', openYt);
document.getElementById('yt-close').addEventListener('click', closeYt);
ytOverlay.addEventListener('click', (e) => {
  if (e.target === ytOverlay) closeYt(); // clicked the dark area, not the panel
});
ytGo.addEventListener('click', searchYt);
ytInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') searchYt();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeYt();
});

// ---------- song suggestions (based on what you download and listen to) ----------
const HIST_KEY = 'lyriq-history';
const DISMISS_KEY = 'lyriq-dismissed';
let listenLog = {};   // song address -> { n: times listened, t: last time }
let dismissed = [];   // YouTube ids you said "not interested" to
try { listenLog = JSON.parse(localStorage.getItem(HIST_KEY)) || {}; } catch {}
try { dismissed = JSON.parse(localStorage.getItem(DISMISS_KEY)) || []; } catch {}

const saveListens = () => {
  try { localStorage.setItem(HIST_KEY, JSON.stringify(listenLog)); } catch {}
};
function recordListen(url) {
  const h = listenLog[url] || { n: 0 };
  listenLog[url] = { n: h.n + 1, t: Date.now() };
  saveListens();
}
function forgetListens(url) {
  delete listenLog[url];
  saveListens();
}

// A song counts as "listened to" after about 30 seconds (or half of a short one) of real playing.
// Skipping around inside the song doesn't count.
let heardSeconds = 0;
let lastHeardAt = 0;
let listenCounted = false;
const resetListen = () => {
  heardSeconds = 0;
  lastHeardAt = 0;
  listenCounted = false;
};
player.addEventListener('loadstart', resetListen);
player.addEventListener('ended', resetListen);
player.addEventListener('timeupdate', () => {
  const t = player.currentTime;
  const delta = t - lastHeardAt;
  if (delta > 0 && delta < 1.5 && !player.paused) heardSeconds += delta;
  lastHeardAt = t;
  const needed = Math.min(30, (isFinite(player.duration) && player.duration > 0 ? player.duration : 60) * 0.5);
  if (!listenCounted && currentUrl && heardSeconds >= needed) {
    listenCounted = true;
    recordListen(currentUrl);
  }
});

// how much a song says about your taste: downloads count more than imported files,
// and listening counts a lot, especially recent listening
function tasteWeight(song) {
  let w = song.ytId ? 1.5 : 0.5;
  const h = listenLog[song.url];
  if (h) w += Math.min(h.n, 10) * 2 * Math.pow(0.5, (Date.now() - h.t) / (30 * 864e5));
  return w;
}

// picks a few songs to base the suggestions on: liked songs are more likely, but not always the same ones
function pickSeeds(count = 3) {
  const pool = library.map((s) => ({ s, w: tasteWeight(s) * (s.url === currentUrl ? 3 : 1) }));
  const seeds = [];
  while (seeds.length < count && pool.length) {
    const total = pool.reduce((sum, x) => sum + x.w, 0);
    let roll = Math.random() * total;
    let i = 0;
    while (i < pool.length - 1 && roll >= pool[i].w) {
      roll -= pool[i].w;
      i++;
    }
    seeds.push(pool.splice(i, 1)[0].s);
  }
  return seeds;
}

// lower case letters and numbers only, so "Song (Official Video)" and "song" compare equal
const normTitle = (s) =>
  String(s).toLowerCase().replace(/\.(mp3|wav|ogg|flac|m4a|aac)$/i, '').replace(/[^\p{L}\p{N}]+/gu, '');

function haveSong(title) {
  const t = normTitle(title);
  if (!t) return false;
  return library.some((s) => {
    const n = normTitle(s.name);
    return n === t || (Math.min(n.length, t.length) >= 6 && (n.includes(t) || t.includes(n)));
  });
}

let suggestLoading = false;
let lastSuggestAt = 0;               // when they were last loaded
const SUGGEST_REFRESH_MS = 30 * 60 * 1000;

// Fills the separate "Suggested for you" section of the YouTube window (search results have their own section)
async function loadSuggestions() {
  if (suggestLoading) return;
  const seeds = pickSeeds(3);
  if (!seeds.length) {
    ytSuggestStatus.textContent = 'Add or play some songs first and I can suggest similar ones.';
    return;
  }

  suggestLoading = true;
  const labels = seeds.map((s) => s.name.replace(/\.(mp3|wav|ogg|flac|m4a|aac)$/i, ''));
  ytSuggestStatus.textContent = 'Finding songs based on what you listen to\u2026';

  try {
    const res = await window.api.ytSuggest({
      seeds: seeds.map((s, i) => ({ name: s.name, artist: s.artist || '', ytId: s.ytId || '', label: labels[i] })),
      exclude: [...library.map((s) => s.ytId).filter(Boolean), ...dismissed], // songs you already have or don't want
    });

    if (res.error) {
      ytSuggestStatus.textContent = 'Could not get suggestions: ' + res.error;
      return;
    }
    const fresh = res.results.filter((v) => !dismissed.includes(v.id) && !haveSong(v.title));
    ytSuggested.innerHTML = '';
    fresh.forEach((v) => addYtRow(v, true));
    ytSuggestStatus.textContent = fresh.length
      ? 'Based on what you listen to: ' + labels.map((l) => `"${l}"`).join(', ')
      : 'No new suggestions right now. They refresh by themselves as you listen.';
    lastSuggestAt = Date.now();
  } finally {
    suggestLoading = false;
  }
}

// Load suggestions in the background, so they are already there when you open the YouTube window.
// Runs a few seconds after startup (so the app opens fast), and again every 30 minutes.
async function backgroundSuggestions() {
  try {
    if (!library.length) return;                                    // nothing to base them on
    if (ytOverlay.classList.contains('open')) return;               // you're looking at the window right now
    const missing = await window.api.ytCheck();
    if (missing.length) return;
    await loadSuggestions();
  } catch {}
}
setTimeout(backgroundSuggestions, 4000);
setInterval(backgroundSuggestions, SUGGEST_REFRESH_MS);

// ---------- drag and drop: songs and folders from Windows ----------
const dropOverlay = document.getElementById('drop-overlay');
let fileDragDepth = 0;
const dragHasFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');

window.addEventListener('dragenter', (e) => {
  if (!dragHasFiles(e)) return;
  e.preventDefault();
  fileDragDepth++;
  dropOverlay.classList.add('show');
});
window.addEventListener('dragover', (e) => {
  if (!dragHasFiles(e)) return;
  e.preventDefault(); // without this the window would try to open the file
  e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', (e) => {
  if (!dragHasFiles(e)) return;
  fileDragDepth = Math.max(0, fileDragDepth - 1);
  if (!fileDragDepth) dropOverlay.classList.remove('show');
});
window.addEventListener('drop', async (e) => {
  dragSongUrl = null;
  if (!dragHasFiles(e)) return;
  e.preventDefault();
  fileDragDepth = 0;
  dropOverlay.classList.remove('show');

  const paths = Array.from(e.dataTransfer.files).map((f) => window.api.getPathForFile(f)).filter(Boolean);
  if (!paths.length) return;

  toast('Adding songs\u2026');
  const picked = await window.api.importPaths(paths);
  if (!picked.length) {
    toast('No songs found in that drop');
    return;
  }
  const before = library.length;
  addSongsToLibrary(picked);
  const added = library.length - before;
  toast(added ? `Added ${added} song${added === 1 ? '' : 's'}` : 'Those songs are already in your library');
  if (currentUrl === null) playSong(picked[0].url, viewId);
  else render();
});

// ---------- search box ----------
searchEl.addEventListener('input', () => {
  searchQuery = searchEl.value;
  renderList();
});
searchEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    searchEl.value = '';
    searchQuery = '';
    renderList();
    searchEl.blur();
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    searchEl.focus();
    searchEl.select();
  }
});

// ---------- find art for songs that were imported before this feature ----------
async function scanMissingArt() {
  if (!window.api.readTags) return;
  const todo = library.filter((s) => !s.scanned);
  let done = 0;

  for (const song of todo) {
    const tags = await window.api.readTags(song.url); // null = file missing or tag reader not installed
    if (!tags) continue;
    if (!library.includes(song)) {   // removed while we were scanning
      if (tags.cover) window.api.deleteCover(tags.cover);
      continue;
    }
    song.scanned = true;
    if (tags.cover) song.cover = tags.cover;
    if (tags.artist) song.artist = tags.artist;

    if (++done % 25 === 0) {
      saveLibrary();
      updateNowArt();
      render();
    }
  }
  if (done % 25 !== 0) {
    saveLibrary();
    updateNowArt();
    render();
  }
}

// ---------- lyrics ----------
const lyricsPanel = document.getElementById('lyrics');
const lyricsToggle = document.getElementById('lyrics-toggle');
const lyricsSub = document.getElementById('lyrics-sub');
const lyricsBody = document.getElementById('lyrics-body');
const lyricsText = document.getElementById('lyrics-text');
const lyricsFindBtn = document.getElementById('lyrics-find');
const lyricsEditBtn = document.getElementById('lyrics-edit');
const LYRICS_OPEN_KEY = 'lyriq-lyrics-open';

let lyricsUrl = null;     // the song the panel is showing lyrics for (always the playing song)
let lyricsRec = null;     // its saved lyrics: { text, source } / { none: true } / null = not loaded yet
let lyricsNote = '';      // a message to show when there are no lyrics (e.g. "no internet")
let lyricsBusy = false;   // true while searching online
let lyricsLines = [];     // [{ t, text }] for time-synced lyrics, empty for plain ones
let lyricsActive = -1;    // index of the line being sung
let lyricsHold = 0;       // don't auto-scroll until this time (you scrolled by hand)
let lyricsToken = 0;      // so a slow answer for a song we already left is ignored

// "[01:23.45] some words" -> [{ t: 83.45, text: 'some words' }]
function parseLrc(text) {
  const stamp = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const stamps = [...raw.matchAll(stamp)];
    if (!stamps.length) continue; // plain lines and tags like [ar:Artist] are skipped
    const words = raw.replace(stamp, '').trim();
    for (const m of stamps) {
      const frac = m[3] ? Number('0.' + m[3]) : 0;
      out.push({ t: Number(m[1]) * 60 + Number(m[2]) + frac, text: words });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

function lyricsMessage(msg) {
  lyricsBody.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'ly-empty';
  box.textContent = msg;
  lyricsBody.appendChild(box);
}

function renderLyrics() {
  lyricsLines = [];
  lyricsActive = -1;
  const song = library.find((s) => s.url === lyricsUrl);
  lyricsSub.textContent = song ? song.name : '';
  lyricsFindBtn.disabled = !song || lyricsBusy;
  lyricsEditBtn.disabled = !song;

  if (!song) return lyricsMessage('Play a song to see its lyrics here.');
  if (lyricsBusy) return lyricsMessage('Searching for lyrics\u2026');
  if (!lyricsRec) return lyricsMessage('Loading\u2026');
  if (!lyricsRec.text) {
    return lyricsMessage(
      (lyricsNote || 'No lyrics found for this song.') +
        '\n\nPress \uD83D\uDD0D to search again, or \u270E to write them yourself.'
    );
  }

  lyricsBody.innerHTML = '';
  const parsed = parseLrc(lyricsRec.text);
  const synced = parsed.length >= 2;

  if (synced) {
    lyricsLines = parsed;
    parsed.forEach((line) => {
      const el = document.createElement('div');
      el.className = 'ly-line';
      el.textContent = line.text || '\u266A';
      el.addEventListener('click', () => {
        if (currentUrl === lyricsUrl && player.duration) player.currentTime = line.t; // jump to this line
      });
      lyricsBody.appendChild(el);
    });
  } else {
    const el = document.createElement('div');
    el.className = 'ly-plain';
    el.textContent = lyricsRec.text;
    lyricsBody.appendChild(el);
  }

  const src = document.createElement('div');
  src.className = 'ly-source';
  src.textContent =
    lyricsRec.source === 'manual'
      ? 'Written by you'
      : (synced ? 'Synced' : 'Plain') + ' lyrics from LRCLIB';
  lyricsBody.appendChild(src);

  lyricsBody.scrollTop = 0;
  updateLyricsLine(true);
}

// Highlights the line being sung and keeps it in the middle of the panel
function updateLyricsLine(instant = false) {
  if (!lyricsLines.length || !lyricsPanel.classList.contains('open')) return;
  if (currentUrl !== lyricsUrl) return;

  const t = player.currentTime + 0.3;
  let idx = -1;
  for (let i = 0; i < lyricsLines.length; i++) {
    if (lyricsLines[i].t <= t) idx = i;
    else break;
  }
  if (idx === lyricsActive) return;

  const els = lyricsBody.children;
  if (lyricsActive >= 0 && els[lyricsActive]) els[lyricsActive].classList.remove('active');
  lyricsActive = idx;
  if (idx < 0 || !els[idx]) return;

  const el = els[idx];
  el.classList.add('active');
  if (Date.now() > lyricsHold) {
    lyricsBody.scrollTo({
      top: el.offsetTop - lyricsBody.clientHeight / 2 + el.clientHeight / 2,
      behavior: instant ? 'auto' : 'smooth',
    });
  }
}
player.addEventListener('timeupdate', () => updateLyricsLine());
player.addEventListener('seeked', () => updateLyricsLine());
lyricsBody.addEventListener('wheel', () => (lyricsHold = Date.now() + 4000), { passive: true });

// Called when a song starts: shows saved lyrics, or searches online if we never looked
async function loadLyrics(song) {
  const token = ++lyricsToken;
  lyricsUrl = song.url;
  lyricsRec = null;
  lyricsNote = '';
  lyricsBusy = false;
  closeLyricsEditor();
  renderLyrics();

  const rec = await window.api.getLyrics(song.url);
  if (token !== lyricsToken) return; // already on another song
  lyricsRec = rec;
  if (!rec) findLyrics(false);       // automatic search
  else renderLyrics();
}

// asked = true when you pressed the search button yourself
async function findLyrics(asked) {
  const song = library.find((s) => s.url === lyricsUrl);
  if (!song || lyricsBusy) return;
  if (
    asked &&
    lyricsRec &&
    lyricsRec.text &&
    lyricsRec.source === 'manual' &&
    !confirm('Replace the lyrics you wrote with lyrics from the internet?')
  ) {
    return;
  }

  const token = lyricsToken;
  lyricsBusy = true;
  renderLyrics();

  const res = await window.api.fetchLyrics({
    url: song.url,
    name: song.name,
    artist: song.artist || '',
    duration: currentUrl === song.url && isFinite(player.duration) ? player.duration : 0,
  });
  if (token !== lyricsToken) return; // song changed while searching
  lyricsBusy = false;

  if (!res || res.error) {
    lyricsNote = (res && res.error) || "Couldn't search for lyrics.";
    if (asked) toast(lyricsNote);
    if (!lyricsRec) lyricsRec = { none: true };
  } else if (res.notFound) {
    lyricsNote = '';
    if (asked) toast('No lyrics found online');
    if (!lyricsRec) lyricsRec = { none: true };
  } else {
    lyricsNote = '';
    lyricsRec = res;
  }
  renderLyrics();
}

function openLyricsEditor() {
  if (!lyricsUrl) return;
  lyricsText.value = lyricsRec && lyricsRec.text ? lyricsRec.text : '';
  lyricsPanel.classList.add('editing');
  lyricsText.focus();
}
function closeLyricsEditor() {
  lyricsPanel.classList.remove('editing');
}

async function saveLyricsText(text) {
  const url = lyricsUrl;
  if (!url) return;
  const rec = await window.api.saveLyrics(url, text);
  if (rec && rec.error) {
    toast(rec.error);
    return;
  }
  if (url !== lyricsUrl) return; // song changed meanwhile (it is still saved for the old one)
  lyricsRec = rec;
  lyricsNote = '';
  closeLyricsEditor();
  renderLyrics();
  toast(rec.text ? 'Lyrics saved' : 'Lyrics removed');
}

// Nothing is playing any more
function clearLyricsView() {
  lyricsToken++;
  lyricsUrl = null;
  lyricsRec = null;
  lyricsNote = '';
  lyricsBusy = false;
  closeLyricsEditor();
  renderLyrics();
}

function setLyricsOpen(on) {
  lyricsPanel.classList.toggle('open', on);
  lyricsToggle.classList.toggle('on', on);
  try { localStorage.setItem(LYRICS_OPEN_KEY, on ? '1' : '0'); } catch {}
  if (on) renderLyrics();
  else closeLyricsEditor();
}

lyricsToggle.addEventListener('click', () => setLyricsOpen(!lyricsPanel.classList.contains('open')));
document.getElementById('lyrics-close').addEventListener('click', () => setLyricsOpen(false));
lyricsFindBtn.addEventListener('click', () => findLyrics(true));
lyricsEditBtn.addEventListener('click', openLyricsEditor);
document.getElementById('lyrics-cancel').addEventListener('click', closeLyricsEditor);
document.getElementById('lyrics-save').addEventListener('click', () => saveLyricsText(lyricsText.value));
document.getElementById('lyrics-clear').addEventListener('click', () => {
  if (confirm('Remove the lyrics for this song?')) saveLyricsText('');
});
lyricsText.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'Enter') saveLyricsText(lyricsText.value);
  if (e.key === 'Escape') closeLyricsEditor();
});

try {
  if (localStorage.getItem(LYRICS_OPEN_KEY) === '1') setLyricsOpen(true);
} catch {}

// ---------- startup ----------
render();
scanMissingArt();