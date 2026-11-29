# Library Preview (Decky Loader Plugin)

A Decky Loader plugin for SteamOS / Steam Big Picture Mode that expands a rich floating preview card when you focus or hover over a game across **Home**, **Library**, or unowned **Wishlist** cards—showing **Title**, **Steam Review Score**, **Metacritic Score**, **Steam Deck & ProtonDB Compatibility**, **HowLongToBeat Time**, **Achievement Progress**, **Genres**, **Short Description**, **Installed Size & Playtime**, a context-aware **Play / Install / View in Store** button, and an auto-playing **Trailer** or **Screenshot Slideshow**.

## Features

- **Gamepad & Pointer Aware**: Triggers after resting focus (`.gpfocus`) or mouse/trackpad hover on a game card, suppresses automatic popups on the card already focused at startup until you interact or move focus, and dismisses cleanly on D-pad navigation, scrolling, or opening side menus.
- **Pre-Buffered Trailers + Mute Toggle (`hls.js` + MP4/WebM)**: Pre-buffers trailers silently during your hover delay and waits until the video frame is ready before revealing the card (eliminating art-to-video flicker), with a configurable controller shortcut (`Y`, `L3`, `R3`) to mute/unmute audio live.
- **Screenshot Slideshow Fallback**: Automatically cycles Steam store screenshots whenever a game has no playable trailer (or when trailers are disabled).
- **Steam Deck Verified + ProtonDB Badges**: Displays Valve's Steam Deck compatibility (`Verified` / `Playable` / `Unsupported`) alongside community ProtonDB tiers (`Platinum` → `Borked` / `Native`).
- **Achievement Counter, Playtime & Disk Size**: Shows `X / Y Achievements` with percentage and progress bar (gold at 100%) plus local playtime and installed disk size.
- **Context-Aware Quick Action Button**: Launches installed/Non-Steam games (**Play**), opens install dialogs for unowned-installed library titles (**Install**), or jumps straight to the Steam Store for unowned games (**View in Store**).
- **Flexible Card Layout & Toggleable Elements**: Customize position (`Over Card`, `Center`, `Top Right`, `Bottom Right`, `Bottom Center`), width (`280–900 px`), height (`Auto` / `Manual`), description lines, dimmed backdrop, and toggle Achievements / Metacritic / Compatibility badges individually.

## Installation on Steam Deck

1. Download **`decky-library-preview.zip`** directly from the [GitHub Releases](https://github.com/MatthewJohnstonDev/decky-library-preview/releases) page *(download the release asset `.zip`, not GitHub's auto-generated "Source code" zip)*.
2. Transfer `decky-library-preview.zip` to your Steam Deck (e.g., via Decky File Server, KDE Connect, SMB, or `scp`).
3. In **Gaming Mode**, open **Quick Access Menu (`...`) → Decky → Settings (Gear icon)**.
4. Enable **Developer Mode**, choose **Install Plugin from ZIP**, and select `decky-library-preview.zip`.

## Development

```bash
npm install --legacy-peer-deps
npm run typecheck
npm run test:frontend
npm run build
npm run package
```

Run Python backend unit tests:

```bash
python -m unittest discover -s tests -v
```
