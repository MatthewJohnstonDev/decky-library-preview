# Library Preview (Decky Loader Plugin)

A Decky Loader plugin for SteamOS and Steam Big Picture Mode built for **browsing your backlog**. Press **`R3`** inside Steam's Library, Home, or Wishlist Browser to toggle a **Split-Screen Side Inspector** that narrows Steam's grid cleanly to the left and displays a full-height trailer, auto-scrolling store description, Steam reviews, Metacritic, Steam Deck & ProtonDB compatibility, HowLongToBeat times, library status, and achievements flush on the right—with zero overlap.

## Features

- **Shortcut-Toggled Split-Screen Side Inspector (`R3`)**:
  - Press **`R3`** (configurable to `L3` or `Y`) on any focused game card to open or close the inspector—casual browsing stays 100% untouched until you invoke it.
  - Narrows Steam's real Library/Home container cleanly to the left while docking a slim, full-height inspector flush on the right (`380 px` default, configurable `280–560 px`).
  - Unifies Steam's top Header bar background seamlessly across the full screen and places controller shortcuts (`Y MUTE`, `L3 NEXT MEDIA`, `R3 CLOSE PREVIEW`) directly into Steam's bottom bar.
- **Sticky Backlog Browse Session**:
  - Once open, **D-pad flicking, scrolling, and switching Library tabs keep the inspector open and update smoothly in place** (~180 ms debounce). Press **`R3`** again to return to full-width Library.
- **Full-Height Auto-Scrolling Description**:
  - Descriptions automatically fill all remaining vertical space underneath the metadata and slowly auto-scroll with soft edge fades whenever a game's summary exceeds the available height.
- **Multi-Trailer & Screenshot Cycling (`L3`) + Live Audio (`Y`)**:
  - Edge-to-edge 16:9 HLS / MP4 / WebM trailer playback with smooth crossfade over instant header artwork and auto-fading status badges.
  - Press **`L3`** (configurable) to skip to additional trailers or the screenshot slideshow, and **`Y`** to mute/unmute live.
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
