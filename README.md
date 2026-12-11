# Library Preview (Decky Loader Plugin)

A Decky Loader plugin for SteamOS and Steam Big Picture Mode built for **browsing your backlog**. Open a sleek **Docked Wide Preview Bar** (or floating card) on Home, in the Library, or on Wishlist Browser to flick rapidly through games and see their trailers or screenshots alongside Steam reviews, Metacritic, Steam Deck & ProtonDB compatibility, HowLongToBeat times, compact library status, achievements, and short store descriptions.

## Features

- **Docked Wide Preview Bar (Auto Top / Bottom Flip)**: Renders a landscape preview bar with a 16:9 trailer on the left and clean store summary on the right. Automatically docks at the bottom when your cursor is in the upper half of the screen and flips smoothly to the top when you scroll down—never covering the game tile you're on. Classic floating modes (`Beside Focused Card`, `Over Focused Card`, `Center`, corners) are also included.
- **Sticky Backlog Browse Session + Instant Shortcut (`R3`)**:
  - Choose between **Shortcut + Auto-Hover**, **Press Shortcut Only (On-Demand)**, or **Auto-Hover Only**.
  - Press **`R3`** (configurable) on any focused game to open or close the preview instantly—with an optional subtle prompt pill above Steam's footer bar.
  - Once open, **D-pad flicking keeps the dock anchored and updates smoothly in place** (~180 ms debounce) so you can scan through dozens of backlog games without waiting on a hover timer every time.
- **Trailers, Multi-Trailer & Screenshot Cycling (`L3`) + Audio Toggle (`Y`)**:
  - Streams HLS / MP4 / WebM trailers with smooth crossfade over instant header artwork and auto-fading status badges.
  - Press **`L3`** (configurable) to skip past logo intros to additional trailers or the screenshot slideshow, and **`Y`** to mute/unmute live (with persistent volume control).
- **Clean Scannable Metadata**:
  - **Steam Deck Verified + ProtonDB** compatibility badges on the media frame.
  - **Single inline stat strip** combining Steam Reviews, Metacritic, HowLongToBeat times, and optional local Library Status (`Installed · 18 GB`, `Unplayed`, or playtime).
  - Compact **Achievement Progress Bar** (gold at 100%) and optional subtle **Controller Hints** footer.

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
