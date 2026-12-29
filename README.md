# LYRIQ

A customizable local music player for your desktop, built with Electron, HTML and JavaScript.

Version 1.2.0

![LYRIQ main window](screenshots/main.png)

![LYRIQ side panel layout](screenshots/side-panel.png)

## Features

- Play your own local music files
- Import songs, search your library and organize playlists
- Shuffle, repeat and volume controls
- Lyrics view, with lyrics fetched from [LRCLIB](https://lrclib.net) or typed in by you
- Customizable look and layout
- Built-in song downloader with recommendations (downloads from YouTube)

## Offline use

Your library and playback work offline. An internet connection is needed for the song downloader and for fetching lyrics online.

## Run from source

You need [Node.js](https://nodejs.org/) 22.12 or newer.

```bash
git clone https://github.com/Hasibunz/lyriq.git
cd lyriq
npm install
npm start
```

Album art from your files' tags needs the `music-metadata` package (version 7). If it isn't installed by `npm install`, run:

```bash
npm install music-metadata@7
```

Without it, the app still works, but embedded album art is skipped.

### Download feature

The song downloader uses yt-dlp and ffmpeg. These tools aren't included in this repository. Put these files in a `bin` folder next to `main.js`:

- `yt-dlp.exe`
- `ffmpeg.exe`
- `ffprobe.exe`
- `deno.exe`

The downloader currently works on Windows only, since the app looks for these `.exe` files. Downloads are saved to `Music\LYRIQ` by default. You can change the folder in Settings.

## Using the app

- Closing or minimizing the window hides it to the system tray. Your music keeps playing. To quit, right-click the tray icon and choose **Quit**.
- Your library, covers and settings are stored in `%APPDATA%\lyriq`. If you used an older version named "hasiplayer", the app keeps using that folder so your data isn't lost.

## Build an installer

Add the `bin` folder first, then run:

```bash
npm run dist
```

The installer is created in `dist/`.

## Disclaimer

The downloader gets audio from YouTube. YouTube's Terms of Service restrict downloading, so use it only for content you own or have permission to download. You are responsible for following copyright law and the terms of the services you use.
