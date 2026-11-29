# Library Preview (Decky Loader Plugin)

A Decky Loader plugin for SteamOS / Steam Big Picture Mode that expands a floating preview card when you focus or hover over a game in your Library or Home screen—showing **Title**, **Steam Review Score**, **Metacritic Score**, **HowLongToBeat Time**, **Achievement Progress**, **Genres**, **Short Description**, **Local Playtime / Install Status**, a quick **Play / Install** action, and an auto-playing **Trailer** (HLS/MP4/WebM).

## Features

- **Gamepad & Pointer Aware**: Triggers after resting focus (`.gpfocus`) or mouse/trackpad hover on a game card, suppresses automatic popups on the card already focused at startup until you interact or move focus, and dismisses immediately on D-pad navigation, scrolling, button press, or opening the Quick Access Menu.
- **Pre-Buffered Trailer Streaming (`hls.js` + MP4/WebM)**: Pre-buffers trailers silently before the hover delay finishes and waits until video is ready before revealing the card (configurable via **Wait for Trailer Before Showing**), eliminating art-to-video flicker.
- **Achievement Counter & Progress Bar**: Displays `X / Y Achievements` and completion percentage (highlighted in gold at 100%) for owned Steam games.
- **HowLongToBeat & Steam Reviews**: Fetches and caches HLTB completion times (`Off`, `Main`, `Main + Extra`, `Completionist`, `All Styles`) and pulls Steam reviews via `IStoreBrowseService` + local `appStore` data.
- **Flexible Card Layout**: Customize card position (`Over Card`, `Center`, `Top Right`, `Bottom Right`, `Bottom Center`), width (`280–900 px`), height (`Auto` or `Manual`), description lines, optional dimmed background, and a Play/Install button with configurable controller shortcut.
- **Non-Steam Shortcut & Offline Support**: Detects non-Steam shortcuts (`appId >= 2147483648`) and offline states gracefully using local Steam artwork/metadata.

## Installation on Steam Deck

1. Build or download `build/decky-library-preview.zip`.
2. Transfer `decky-library-preview.zip` to your Steam Deck (e.g., via Decky File Server, KDE Connect, SMB, or `scp`).
3. In **Gaming Mode**, open the **Quick Access Menu (`...`) → Decky → Settings (Gear icon)**.
4. Enable **Developer Mode**, then choose **Install Plugin from ZIP** and select `decky-library-preview.zip`.

## Development

```bash
npm install --legacy-peer-deps
npm run typecheck
npm run build
npm run test:frontend
npm run package
```

Run Python backend unit tests:

```bash
python -m unittest discover -s tests -v
```
