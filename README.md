# Library Preview (Decky Loader Plugin)

[![Latest Release](https://img.shields.io/github/v/release/MatthewJohnstonDev/decky-library-preview)](https://github.com/MatthewJohnstonDev/decky-library-preview/releases/latest)
[![CI and Release](https://github.com/MatthewJohnstonDev/decky-library-preview/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/MatthewJohnstonDev/decky-library-preview/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Focus a game in Steam Home or Library and press **R3** on a controller or **F10** on a keyboard to open the inspector. Browse with the D-pad or arrow keys, or switch Library tabs to compare games. The Preview hint follows your input method. Press the shortcut again to return to the full grid.

With a mouse, hover over a game and click **Preview**. Click the shortcut labels to control playback or close the inspector. You can also click the audio badge on a trailer to toggle mute.

> [!NOTE]
> **Early development:** This plugin started out as a personal project for my own setup, so expect some rough edges and a bit of jank in places. It has not yet been tested across a wide variety of SteamOS devices, screen resolutions, or Linux gaming distros (such as Bazzite). If you hit layout quirks or bugs on your setup, feel free to open an [issue](https://github.com/MatthewJohnstonDev/decky-library-preview/issues).

## Inspector

In Quick Access, **Auto Width** uses 20–50% of your screen. The default is 30% (384 px on the Deck, 576 px at 1080p). **Maximum Width** caps it at 760 px by default. Adjust the slider or enter a value between 280 and 1,920 px. The inspector stays at least 280 px wide. Turn Auto off to restore your separate fixed width of 280–560 px.

Below the title are Valve's Deck rating and the ProtonDB tier, then the Steam review score (optionally with the last 30 days) and Metacritic, the store description and HowLongToBeat times. Anything you turn off in **Displayed Details** is left out. The background takes a subtle tint from the game's artwork.

Trailers use the inspector width and the video's aspect ratio. Very tall videos scale down to leave space for the details. The title, ratings and playtimes stay in place while a long description scrolls. If there isn't enough room for that, everything below the player scrolls together. Opening a game's context menu keeps the inspector on that game until you dismiss the menu or navigate away.

In **Displayed Details**, set **Details Auto-Scroll** to Off, Slow, Normal or Fast. If the description doesn't fit, scrolling begins after four seconds. Swipe or use the mouse wheel over the scrolling text to take over until you change games. **Reduce Motion** keeps text and screenshots still, removes entrance animations and waits for a button press before playing a trailer.

## Playback

Choose a **Playback Mode** in **Trailers & Media**.

- **Automatic** starts a muted trailer by default after you settle on a game.
- **On demand** shows artwork first. Press **L3** or **F11** to start a trailer, then press again to cycle through available media.
- **Screenshots only** cycles through store screenshots without loading video. Press **L3** or **F11** to advance manually.

Use **Y** or **F5** to mute or unmute a trailer. The footer shows available actions for your current input method. You can reassign controller buttons in Quick Access. Disabling a media shortcut also disables its keyboard key.

## Offline library

The plugin saves store details and header artwork as you browse. Before travelling, open **Offline Library → Preload Installed Games** while connected. Preloading runs in the background and can be stopped from the same panel. It skips non-Steam shortcuts and uses Steam, plus ProtonDB and HowLongToBeat when enabled. If Steam limits requests, try again later. Games that are already cached are skipped quickly, so you can stop and resume.

An **Offline** label appears when the browser reports no connection or a store connection fails. **Cached** marks older data while the plugin tries to refresh it. Videos and screenshot slideshows require a connection.

A failed refresh never removes saved details. If Steam or HowLongToBeat can't be reached, returns nothing usable or stops listing a game, the inspector keeps what it saved and tries again later. Lookups that failed while you were offline run again as soon as the connection returns.

The cache defaults to 128 MB. Choose a limit between 32 and 512 MB, or use **Clear Offline Cache** to remove saved data. If the library exceeds the limit, older header images are removed first.

## Heroic games

If the Heroic Integration plugin is also installed, Heroic games that it has matched to a Steam release show that release's trailers, description, reviews and HowLongToBeat time. Unmatched games appear as non-Steam games.

Other non-Steam shortcuts can only be found on HowLongToBeat by the name they have in your library, which may be one you typed. They aren't looked up unless you turn on **Look Up Non-Steam Games** below **HowLongToBeat Time** in Quick Access.

## Privacy

Library Preview has no analytics or telemetry, and nothing is sent to its developer. Your Deck contacts these services directly, which also tells them your IP address:

| Service | When | What it receives |
| --- | --- | --- |
| Steam Store and Steam Web API | When you open a Steam game or preload installed games | The game's Steam app ID |
| Steam's image and video servers | When artwork, screenshots or trailers load | The address of the image or video |
| ProtonDB | When **Show Deck & ProtonDB Badges** is on | The game's Steam app ID |
| HowLongToBeat | When **HowLongToBeat Time** isn't Off | The game's Steam title, including for Heroic games matched to Steam |
| HowLongToBeat | When **Look Up Non-Steam Games** is also on | The shortcut's library name, including for matched Heroic games when the Steam title is unavailable |

Store details, header artwork and HowLongToBeat times are saved in `~/homebrew/data/decky-library-preview/`, and **Clear Offline Cache** deletes them. Settings are saved in `~/homebrew/settings/decky-library-preview/`. If either file is damaged, the plugin starts a new one and keeps the damaged copy beside it. Error logs name games by app ID, not by title.

## Compatibility

Works with Decky Loader v3 and v4, on both older Steam clients and the React 19 client. The same ZIP covers all of them. Decky Loader supplies `@decky/ui` and React at runtime, so you don't need a separate build.

`@decky/api` is held at 1.1.x on purpose. Version 1.2 requests an API that only Decky Loader v4 provides, and this plugin doesn't use it.

## Installation on Steam Deck

1. Download **`decky-library-preview.zip`** directly from the [GitHub Releases](https://github.com/MatthewJohnstonDev/decky-library-preview/releases) page *(download the release asset `.zip`, not GitHub's auto-generated "Source code" zip)*.
2. Transfer `decky-library-preview.zip` to your Steam Deck (e.g., via Decky File Server, KDE Connect, SMB, or `scp`).
3. In **Gaming Mode**, open **Quick Access Menu (`...`) → Decky → Settings (Gear icon)**.
4. Enable **Developer Mode**, choose **Install Plugin from ZIP**, and select `decky-library-preview.zip`.

## Development

```bash
# Install dependencies
npm ci

# Typecheck, check Python, build, package, verify the ZIP and run all tests.
# CI runs the same command; a change is not done until it passes.
npm run check

# Install a test build on this Deck and restart Decky (asks for sudo).
# Undo with: npx decky-kit rollback
npm run deploy
```

Contributions, bug reports, and feature requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
