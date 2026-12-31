# Captionora

**Memes and captioned videos, made beautiful.**

Captionora is a free, open-source desktop meme maker for images **and** videos — original templates and layouts, captions, stickers, filters and timed video captions, with one-click export. No copyrighted meme images are bundled; every template and layout is original.

![Captionora](docs/screenshots/hero.png)

## Screenshots

| Light | Templates | Editor |
| --- | --- | --- |
| ![Light theme](docs/screenshots/light.png) | ![Templates](docs/screenshots/templates.png) | ![Editor](docs/screenshots/editor.png) |

| Video | Settings |
| --- | --- |
| ![Video editor](docs/screenshots/video.png) | ![Settings](docs/screenshots/settings.png) |

## Features

- **Import anything** — image or video by file picker, drag-and-drop, or paste.
- **Aspect presets** for the places memes actually go.
- **Text layers, styles and 20 bundled fonts** — stack, reorder and restyle captions freely; every font previews in its own shapes and works offline.
- **Whole-app font** — Nunito by default across every screen, switchable in Settings.
- **Original stickers, shapes, drawing and a blur brush** — all drawn in-app, nothing borrowed.
- **Filters** to finish the look in one pass.
- **Video tools** — trim, speed control and timed captions that appear exactly when they should.
- **Export** — PNG, JPG or WebP at 1x or 2x; video as WebM (MP4 only where the runtime supports it); GIF for short clips.
- **Project library** with autosave, undo and a full layers panel.
- **Settings** behind a small circular gear button — a popup over the app, never a separate page.
- **Dark / Light / Device themes**, plus style options to make it yours.
- **Updates** — manual check against the latest Makerxm800/Captionora release, with silent Windows Setup install. Automatic checking is off by default.

## Download

Get the latest release from the Releases page. Version 1.0.0 ships:

| Platform | File |
| --- | --- |
| Windows x64 (installer) | `Captionora-1.0.0-x64-Setup.exe` |
| Windows x64 (portable) | `Captionora-1.0.0-x64-Portable.exe` |
| macOS Apple Silicon | `Captionora-1.0.0-arm64.dmg` |
| macOS Intel | `Captionora-1.0.0-x64.dmg` |
| Linux x64 | `Captionora-1.0.0-x64.AppImage` |
| Linux x64 (Debian/Ubuntu) | `Captionora-1.0.0-x64.deb` |

## Honest limits

- Builds are **unsigned and unnotarized** for now, so Windows SmartScreen and macOS Gatekeeper will warn on first launch.
- The Windows/macOS silent-update path and the installers are unproven until tested on real machines.
- Video export runs in **realtime** via MediaRecorder — a 30-second clip takes about 30 seconds to export.
- Original audio is included only where the platform's capture allows it.
- Fonts are **bundled locally** (see Fonts below), so the whole app and your memes look the same on every PC, fully offline. Emoji still use your system's emoji font.

## Fonts

The whole app uses a bundled UI font — **Nunito** by default, switchable in
Settings → App font (Nunito, Quicksand, Bricolage Grotesque, Outfit) — and the
caption library bundles 20 fonts total: Anton, Bebas Neue, Archivo Black,
Luckiest Guy, Bangers, Fredoka, Permanent Marker, Caveat, Audiowide, Playfair
Display, Cinzel, Creepster, Pacifico, Lobster, Righteous and Space Mono, plus
the four app fonts. Every entry in the font picker previews in its own font and
exports with the real bundled font.

These are third-party open-license fonts, **not original to Captionora**:
SIL Open Font License 1.1 for all of them except Luckiest Guy and Permanent
Marker (Apache License 2.0). Full license texts ship in
`src/renderer/fonts/licenses/`.

## Build from source

Requires Node 24.

```sh
npm ci
npm test
npm start
```

Package it:

```sh
npm run pack   # unpacked app for testing
npm run dist   # installers for your platform
```

## Code signing policy

Captionora releases are currently **unsigned**. Code signing via SignPath Foundation is planned for a later release; until then, no release should be described as signed. Download only from the official Makerxm800/Captionora releases.

## License

MIT — see [LICENSE](LICENSE).
