# LYRIQ

A customizable local music player for your desktop, built with Electron, HTML and JavaScript.

Version 1.2.0

![LYRIQ main window](screenshots/main.png)

![LYRIQ side panel layout](screenshots/side-panel.png)

## Features

- Play your own local music files
- Import songs, search your library and organize playlists
- Shuffle, repeat and volume controls
- Lyrics view
- Customizable look and layout
- Built-in song downloader with recommendations

## Offline use

LYRIQ runs offline. Only the download feature needs an internet connection.

## Run from source

You need [Node.js](https://nodejs.org/) 22.12 or newer.

```bash
git clone https://github.com/YOUR-USERNAME/lyriq.git
cd lyriq
npm install
npm start
```

The download feature needs extra tools in a `bin` folder, which isn't included in this repository.

## Build an installer

Add the `bin` folder first, then run:

```bash
npm run dist
```

The installer is created in `dist/`.

## Disclaimer

Only download content that you own or have permission to download. You are responsible for following copyright law and the terms of the services you use.
