# Library Preview (Decky Loader Plugin)

A Decky Loader plugin for SteamOS and Steam Big Picture Mode built for **browsing your backlog**. Press **`R3`** inside Steam's Library, Home, or Wishlist Browser to slide open a **Split-Screen Side Inspector** that narrows Steam's grid cleanly to the left and displays a full-height trailer, store summary, Steam reviews, Metacritic, Steam Deck & ProtonDB compatibility, HowLongToBeat times, library status, and achievements flush on the right—with zero overlap.

## Features

- **True Split-Screen Side Inspector (`R3` Toggle)**:
  - Narrows Steam's real Library/Home container cleanly to the left (~64% width) so Steam's own tabs, collections, search, filters, and virtualized game grid reflow natively with **zero covered game cards**.
  - Renders a flush, full-height inspector pane on the right (~36% width, configurable `340–620 px`) with a large crisp 16:9 trailer stage, developer & year subtitle, readable 5-line store description, scannable stat strip, achievements bar, and footer control hints.
  - Classic **Docked Wide Bar** (`Auto Top/Bottom`, `Bottom`, `Top`) and floating modes (`Beside Card`, `Over Card`, `Center`, corners) remain available in QAM settings.
- **Sticky Backlog Browse Session**:
  - Defaults to **Press Shortcut Only (`R3`)** with a subtle bottom-right prompt hint so casual browsing stays 100% untouched (or switch to `Shortcut + Auto-Hover` / `Auto-Hover Only`).
  - Once open, **D-pad flicking, scrolling, and switching Library tabs keep the inspector open and update smoothly in place** (~180 ms debounce). Press **`R3`** again to collapse back to full-width Library.
- **Multi-Trailer & Screenshot Cycling (`L3`) + Live Audio (`Y`)**:
  - Streams HLS / MP4 / WebM trailers with smooth crossfade over instant header artwork and auto-fading status badges.
  - Press **`L3`** (configurable) to skip past logo intros to additional trailers or the screenshot slideshow, and **`Y`** to mute/unmute live.
- **Clean Scannable Metadata**:
  - **Steam Deck Verified + ProtonDB** compatibility badges on the media frame.
  - **Single inline stat strip** combining Steam Reviews, Metacritic, HowLongToBeat times, and optional local Library Status (`Installed · 18 GB`, `Unplayed`, or playtime).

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
