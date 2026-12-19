# Library Preview (Decky Loader Plugin)

[![Latest Release](https://img.shields.io/github/v/release/MatthewJohnstonDev/decky-library-preview)](https://github.com/MatthewJohnstonDev/decky-library-preview/releases/latest)
[![CI and Release](https://github.com/MatthewJohnstonDev/decky-library-preview/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/MatthewJohnstonDev/decky-library-preview/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Press **R3** on a game in Steam Home or Library to open the inspector. Browse with the D-pad or switch Library tabs to compare games. Press **R3** again to return to the full grid.

> [!NOTE]
> **Early development:** This plugin started out as a personal project for my own setup, so expect some rough edges and a bit of jank in places. It has not yet been tested across a wide variety of SteamOS devices, screen resolutions, or Linux gaming distros (such as Bazzite). If you hit layout quirks or bugs on your setup, feel free to open an [issue](https://github.com/MatthewJohnstonDev/decky-library-preview/issues).

## Inspector

**Auto Width** uses about 30% of the screen (384 px on the Deck, 576 px at 1080p), within 280–760 px. New installs start on Auto. Existing installs keep their fixed width. Turn Auto off in Quick Access to choose 280–560 px. Text grows with the inspector when there is enough height.

Alongside all-time reviews, Metacritic and HowLongToBeat, the inspector can show the full release date, publisher, the last 30 days of Steam reviews, Valve’s Deck compatibility notes and DLC count. Icons indicate controller support, multiplayer, co-op, Steam Cloud and Remote Play Together. Steam supplies playtime, last played and two-week activity locally, even offline.

Short screens drop optional rows as space runs out. The first Deck limitation, play history and game features take priority over recent reviews, additional Deck notes and the publisher. The description fills the remaining space, with achievements at the bottom. Opening a game's context menu keeps the inspector on that game until you dismiss the menu or navigate away.

In **Displayed Details**, set **Description Auto-Scroll** to Off, Slow, Normal or Fast. Long summaries pause for four seconds before scrolling. **Reduce Motion** keeps text and screenshots still, removes entrance animations and waits for a button press before playing a trailer.

## Playback

Choose a **Playback Mode** in **Trailers & Media**.

- **Automatic** starts a muted trailer by default after you settle on a game.
- **On demand** shows artwork first. Press **L3** to start a trailer, then press again to cycle through available media.
- **Screenshots only** cycles through store screenshots without loading video. Press **L3** to advance manually.

Use **Y** to mute or unmute a trailer. The footer shows available actions. You can reassign the buttons in Quick Access.

## Offline library

The plugin saves store details and header artwork as you browse. Before travelling, open **Offline Library → Preload Installed Games** while connected. Preloading runs in the background and can be stopped from the same panel. It skips non-Steam shortcuts and uses Steam, plus ProtonDB and HowLongToBeat when enabled. If Steam limits requests, try again later. Already cached items are reused.

An **Offline** label appears when the browser reports no connection or a store connection fails. **Cached** marks older data while the plugin tries to refresh it. Videos and screenshot slideshows require a connection.

A failed refresh never removes saved details. If Steam or HowLongToBeat can't be reached, returns nothing usable or stops listing a game, the inspector keeps what it saved and tries again later. Lookups that failed while you were offline run again as soon as the connection returns.

The cache defaults to 128 MB. Choose a limit between 32 and 512 MB, or use **Clear Offline Cache** to remove saved data. If the library exceeds the limit, older header images are removed first.

## Heroic games

If the Heroic Integration plugin is also installed, Heroic games that it has matched to a Steam release show that release's trailers, description, reviews and HowLongToBeat time. Steam achievements are left out because Heroic copies don't earn them. Unmatched games appear as non-Steam games.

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

Playtime, install size and achievements come from Steam on your Deck and aren't sent anywhere. Store details, header artwork and HowLongToBeat times are saved in `~/homebrew/data/decky-library-preview/`, and **Clear Offline Cache** deletes them. Settings are saved in `~/homebrew/settings/decky-library-preview/`. Error logs name games by app ID, not by title.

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
