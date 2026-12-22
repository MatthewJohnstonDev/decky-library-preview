import asyncio
import logging
import sys
import tempfile
import threading
import types
import unittest
from pathlib import Path
from unittest.mock import patch

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))


def install_mock_decky(settings_dir: str, runtime_dir: str) -> types.ModuleType:
    existing = sys.modules.get("decky")
    if isinstance(existing, types.ModuleType):
        existing.DECKY_PLUGIN_SETTINGS_DIR = settings_dir
        existing.DECKY_PLUGIN_RUNTIME_DIR = runtime_dir
        return existing
    mock_decky = types.ModuleType("decky")
    mock_decky.DECKY_PLUGIN_SETTINGS_DIR = settings_dir
    mock_decky.DECKY_PLUGIN_RUNTIME_DIR = runtime_dir
    mock_decky.logger = logging.getLogger("decky_test")
    mock_decky.logger.addHandler(logging.NullHandler())
    sys.modules["decky"] = mock_decky
    return mock_decky


_TEMP_ROOT = tempfile.TemporaryDirectory()
install_mock_decky(
    settings_dir=str(Path(_TEMP_ROOT.name) / "settings"),
    runtime_dir=str(Path(_TEMP_ROOT.name) / "runtime"),
)

import main  # noqa: E402


class TestParsingHelpers(unittest.TestCase):
    def test_clean_html_text(self) -> None:
        raw = "An <b>epic</b> &amp; unforgiving &quot;RPG&quot;<br>adventure!"
        self.assertEqual(
            main.clean_html_text(raw),
            'An epic & unforgiving "RPG" adventure!',
        )

    def test_extract_best_trailer_prefers_highlight_and_hls(self) -> None:
        movies = [
            {
                "id": 1,
                "name": "Gameplay Clip",
                "highlight": False,
                "thumbnail": "https://example.com/1.jpg",
                "mp4": {"480": "https://example.com/1_480.mp4"},
            },
            {
                "id": 2,
                "name": "Launch Trailer",
                "highlight": True,
                "thumbnail": "https://example.com/2.jpg",
                "hls_h264": "https://example.com/2/hls_264_master.m3u8",
                "mp4": {"480": None, "max": None},
                "webm": {"480": "https://example.com/2_480.webm"},
            },
        ]
        trailer = main.extract_best_trailer(movies)
        self.assertIsNotNone(trailer)
        assert trailer is not None
        self.assertEqual(trailer["name"], "Launch Trailer")
        self.assertEqual(
            trailer["hlsUrl"], "https://example.com/2/hls_264_master.m3u8"
        )
        self.assertEqual(trailer["webmUrl"], "https://example.com/2_480.webm")

        all_trailers = main.extract_trailers(movies, limit=4)
        self.assertEqual(len(all_trailers), 2)
        self.assertEqual(all_trailers[0]["name"], "Launch Trailer")
        self.assertEqual(all_trailers[1]["name"], "Gameplay Clip")

    def test_extract_trailers_captures_dash_av1_including_av1_only_movies(self) -> None:
        movies = [
            {
                "id": 10,
                "name": "AV1 Only",
                "highlight": False,
                "dash_av1": "https://video.akamai.steamstatic.com/store_trailers/1/10/dash_av1.mpd?t=1",
            },
            {
                "id": 11,
                "name": "Dual CMAF",
                "highlight": True,
                "hls_h264": "https://video.akamai.steamstatic.com/store_trailers/1/11/hls_264_master.m3u8?t=2",
                "dash_h264": "https://video.akamai.steamstatic.com/store_trailers/1/11/dash_h264.mpd?t=2",
                "dash_av1": "https://video.akamai.steamstatic.com/store_trailers/1/11/dash_av1.mpd?t=2",
            },
        ]
        trailers = main.extract_trailers(movies, limit=4)
        self.assertEqual(len(trailers), 2)
        self.assertEqual(trailers[0]["name"], "Dual CMAF")
        self.assertEqual(
            trailers[0]["dashAv1Url"],
            "https://video.akamai.steamstatic.com/store_trailers/1/11/dash_av1.mpd?t=2",
        )
        self.assertEqual(
            trailers[0]["hlsUrl"],
            "https://video.akamai.steamstatic.com/store_trailers/1/11/hls_264_master.m3u8?t=2",
        )
        self.assertEqual(trailers[1]["name"], "AV1 Only")
        self.assertIsNone(trailers[1]["hlsUrl"])
        self.assertEqual(
            trailers[1]["dashAv1Url"],
            "https://video.akamai.steamstatic.com/store_trailers/1/10/dash_av1.mpd?t=1",
        )

    def test_parse_steam_responses_combines_details_and_reviews(self) -> None:
        details = {
            "1245620": {
                "success": True,
                "data": {
                    "name": "ELDEN RING",
                    "short_description": "Rise, <i>Tarnished</i>.",
                    "header_image": "https://cdn.example/header.jpg",
                    "genres": [{"description": "Action"}, {"description": "RPG"}],
                    "release_date": {"coming_soon": False, "date": "Feb 24, 2022"},
                    "metacritic": {"score": 94},
                    "developers": ["FromSoftware, Inc."],
                    "publishers": ["Bandai Namco", "  "],
                    "controller_support": "full",
                    "categories": [{"id": 28}, {"id": 1}, None, {"id": "invalid"}],
                    "dlc": [101, 102],
                    "movies": [
                        {
                            "name": "Overview",
                            "highlight": True,
                            "thumbnail": "https://cdn.example/thumb.jpg",
                            "hls_h264": "https://cdn.example/master.m3u8",
                        }
                    ],
                },
            }
        }
        reviews = {
            "success": 1,
            "query_summary": {
                "review_score_desc": "Very Positive",
                "total_positive": 920,
                "total_negative": 80,
                "total_reviews": 1000,
            },
        }

        parsed = main.parse_steam_responses(1245620, details, reviews)
        self.assertEqual(parsed["status"], "ok")
        self.assertEqual(parsed["title"], "ELDEN RING")
        self.assertEqual(parsed["shortDescription"], "Rise, Tarnished.")
        # Details the inspector no longer shows aren't kept.
        for key in ("releaseYear", "releaseDate", "developers", "publishers", "controllerSupport",
                    "categories", "dlcCount"):
            self.assertNotIn(key, parsed)
        self.assertEqual(parsed["metacriticScore"], 94)
        self.assertEqual(parsed["reviewScoreDesc"], "Very Positive")
        self.assertEqual(parsed["reviewPercent"], 92)
        self.assertEqual(parsed["totalReviews"], 1000)
        self.assertEqual(parsed["genres"], ["Action", "RPG"])
        self.assertEqual(
            parsed["trailer"]["hlsUrl"], "https://cdn.example/master.m3u8"
        )
        self.assertEqual(len(parsed["trailers"]), 1)

    def test_parse_steam_responses_supports_store_browse_reviews(self) -> None:
        details = {
            "413150": {
                "success": True,
                "data": {
                    "name": "Stardew Valley",
                    "short_description": "Farm life",
                },
            }
        }
        store_browse_reviews = {
            "response": {
                "store_items": [
                    {
                        "appid": 413150,
                        "platforms": {"steam_deck_compat_category": 3},
                        "reviews": {
                            "summary_filtered": {
                                "review_count": 908405,
                                "percent_positive": 98,
                                "review_score_label": "Overwhelmingly Positive",
                            }
                        },
                    }
                ]
            }
        }
        parsed = main.parse_steam_responses(
            413150, details, store_browse_reviews, {"tier": "Platinum"}
        )
        self.assertEqual(parsed["reviewScoreDesc"], "Overwhelmingly Positive")
        self.assertEqual(parsed["reviewPercent"], 98)
        self.assertEqual(parsed["totalReviews"], 908405)
        self.assertEqual(parsed["deckCategory"], 3)
        self.assertEqual(parsed["protondbTier"], "platinum")
        self.assertEqual(main.parse_protondb_tier({"tier": "GOLD"}), "gold")
        self.assertIsNone(main.parse_protondb_tier({"tier": "invalid"}))


class TestPluginBackend(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        install_mock_decky(
            settings_dir=str(Path(self.tmp.name) / "settings"),
            runtime_dir=str(Path(self.tmp.name) / "runtime"),
        )
        self.plugin = main.Plugin()
        await self.plugin._main()

    async def asyncTearDown(self) -> None:
        await self.plugin._unload()
        self.tmp.cleanup()

    async def test_auto_width_preserves_existing_fixed_width_and_new_preferences(self):
        self.assertTrue((await self.plugin.get_settings())["autoWidth"])
        self.plugin.settings_file.write_text('{"settingsVersion":5,"splitWidth":520}')
        self.plugin.settings = self.plugin._load_settings_from_disk()
        self.assertFalse(self.plugin.settings["autoWidth"])
        await self.plugin.save_settings({"autoWidth": True, "showRecentReviews": True})
        saved = self.plugin._load_settings_from_disk()
        self.assertTrue(saved["autoWidth"])
        self.assertEqual(saved["splitWidth"], 520)
        self.assertTrue(saved["showRecentReviews"])

    async def test_new_installs_hide_recent_reviews_and_retired_settings_are_dropped(self):
        defaults = await self.plugin.get_settings()
        self.assertFalse(defaults["showRecentReviews"])
        self.assertTrue(defaults["showMetacritic"])
        self.plugin.settings_file.write_text(
            '{"settingsVersion":5,"showRecentReviews":true,"showPublisher":true,"showFeatures":true,'
            '"showLibraryStatus":false,"showAchievements":false,"showGenres":true}')
        self.plugin.settings = self.plugin._load_settings_from_disk()
        self.assertTrue(self.plugin.settings["showRecentReviews"])
        self.assertTrue(self.plugin.settings["showGenres"])
        # Settings for removed details are left behind on the next save.
        saved = await self.plugin.save_settings({"showControlHints": False})
        for key in ("showPublisher", "showFeatures", "showLibraryStatus", "showAchievements"):
            self.assertNotIn(key, saved)
            self.assertNotIn(key, self.plugin._load_settings_from_disk())

    async def test_auto_width_percentage_is_saved_and_validated_separately(self):
        self.plugin.settings_file.write_text('{"settingsVersion":5,"autoWidth":true,"splitWidth":460}')
        self.plugin.settings = self.plugin._load_settings_from_disk()
        self.assertEqual(self.plugin.settings["autoWidthPercent"], 30)
        self.assertEqual(self.plugin.settings["autoWidthMax"], 760)
        await self.plugin.save_settings({"autoWidthPercent": 37, "autoWidthMax": 1023})
        await self.plugin.save_settings({"autoWidth": False})
        saved = self.plugin._load_settings_from_disk()
        self.assertEqual(saved["autoWidthPercent"], 37)
        self.assertEqual(saved["autoWidthMax"], 1023)
        self.assertEqual(saved["splitWidth"], 460)
        for value, expected in [(5, 20), (100, 50), ("wide", 30), (True, 30)]:
            saved = await self.plugin.save_settings({"autoWidthPercent": value})
            self.assertEqual(saved["autoWidthPercent"], expected)
        for value, expected in [(0, 280), (3000, 1920), (None, 760)]:
            saved = await self.plugin.save_settings({"autoWidthMax": value})
            self.assertEqual(saved["autoWidthMax"], expected)
        self.plugin.settings_file.write_text('{"autoWidthPercent":-10}')
        self.assertEqual(self.plugin._load_settings_from_disk()["autoWidthPercent"], 20)

    async def test_preload_caches_recent_reviews_without_deck_reports(self):
        def fetch(url):
            if "appdetails" in url:
                return {"42": {"success": True, "data": {"name": "Sample"}}}
            if "GetItems" in url:
                return {"response": {"store_items": [
                    {"appid": 42, "platforms": {"steam_deck_compat_category": 2}}
                ]}}
            if "appreviewhistogram/42" in url:
                return {"success": 1, "results": {
                    "rollups": [{"recommendations_up": 10, "recommendations_down": 20}],
                    "recent": [{"recommendations_up": 2, "recommendations_down": 1},
                               {"recommendations_up": 0, "recommendations_down": 0}],
                }}
            if "protondb" in url:
                return {"tier": "platinum"}
            raise AssertionError(url)

        self.plugin.settings["hltbDisplay"] = "off"
        self.plugin.settings["showRecentReviews"] = True
        with (patch.object(self.plugin, "_fetch_json_sync", side_effect=fetch) as http,
              patch.object(self.plugin, "_fetch_header_sync", return_value=("image/jpeg", b"art"))):
            for _ in range(2):
                self.assertTrue(await self.plugin.start_preload([42]))
                await self.plugin._preload_task
            self.assertEqual(http.call_count, 4)
            self.assertFalse(any("deckappcompatibility" in call.args[0] for call in http.call_args_list))
            self.assertEqual((await self.plugin.get_preview_extra(42, "recent"))["recentReviewPercent"], 66)
            self.plugin._db_conn.execute("UPDATE game_previews SET fetched_at = 0")
            cached = await self.plugin.get_preview_details(42, cache_only=True)
            self.assertTrue(cached["stale"])
            self.assertEqual(cached["recentReviewPercent"], 66)
            self.assertEqual(cached["protondbTier"], "platinum")
            self.assertEqual(http.call_count, 4)

    async def test_disabled_or_unavailable_extras_do_not_poison_the_preview(self):
        self.plugin._write_cache(42, {"appId": 42, "status": "ok", "title": "Saved"}, False)
        self.plugin.settings.update(showRecentReviews=False, showCompatibilityBadges=False)
        with patch.object(self.plugin, "_fetch_json_sync", side_effect=main.RateLimitError()) as fetch:
            # Deck notes are no longer looked up at all.
            for kind in ("recent", "deck"):
                self.assertEqual(await self.plugin.get_preview_extra(42, kind), {})
            fetch.assert_not_called()
            self.plugin.settings.update(showRecentReviews=True, showCompatibilityBadges=True)
            for _ in range(2):
                self.assertEqual(await self.plugin.get_preview_extra(42, "recent"), {})
            fetch.assert_called_once()
            self.assertEqual(await self.plugin.get_preview_extra(42, "deck"), {})
            fetch.assert_called_once()
        with patch.object(self.plugin, "_fetch_json_sync", return_value={"success": 0}) as fetch:
            self.assertEqual(await self.plugin.get_preview_extra(42, "protondb"), {})
            fetch.assert_called_once()
        data = await self.plugin.get_preview_details(42, cache_only=True)
        self.assertNotIn("recentReady", data)
        self.assertFalse(data.get("protondbReady"))
        self.assertEqual(data["title"], "Saved")
        self.assertIsNone(main.parse_recent_reviews({"success": 1, "results": {"recent": []}})["recentReviewPercent"])

    async def test_settings_persistence_and_clamping(self) -> None:
        defaults = await self.plugin.get_settings()
        self.assertTrue(defaults["enabled"])
        self.assertEqual(defaults["settingsVersion"], 5)
        self.assertEqual(defaults["toggleShortcut"], "r3")
        self.assertEqual(defaults["mediaCycleShortcut"], "l3")
        self.assertTrue(defaults["showTriggerPrompt"])
        self.assertTrue(defaults["showDescription"])
        self.assertFalse(defaults["showGenres"])
        for key in ("showLibraryStatus", "showAchievements", "showFeatures", "showPublisher"):
            self.assertNotIn(key, defaults)
        self.assertTrue(defaults["showControlHints"])
        self.assertNotIn("showOnWishlist", defaults)
        self.assertEqual(defaults["splitWidth"], 380)
        self.assertNotIn("triggerMode", defaults)
        self.assertNotIn("cardPosition", defaults)
        self.assertNotIn("hoverDelayMs", defaults)

        saved = await self.plugin.save_settings(
            {
                "toggleShortcut": "l3",
                "mediaCycleShortcut": "r3",
                "showTriggerPrompt": False,
                "splitWidth": 900,
                "showDescription": False,
                "showGenres": True,
                "showLibraryStatus": False,
                "showControlHints": False,
                "showOnWishlist": False,
                "muteShortcut": "l3",
                "screenshotSlideshow": False,
                "showAchievements": False,
                "showMetacritic": False,
                "showCompatibilityBadges": False,
                "autoPlayTrailer": False,
                "maxResolution": 720,
            }
        )
        self.assertEqual(saved["toggleShortcut"], "l3")
        self.assertEqual(saved["mediaCycleShortcut"], "r3")
        self.assertFalse(saved["showTriggerPrompt"])
        self.assertEqual(saved["muteShortcut"], "l3")
        self.assertFalse(saved["screenshotSlideshow"])
        self.assertNotIn("showAchievements", saved)
        self.assertFalse(saved["showMetacritic"])
        self.assertFalse(saved["showCompatibilityBadges"])
        self.assertNotIn("showLibraryStatus", saved)
        self.assertFalse(saved["showControlHints"])
        self.assertNotIn("showOnWishlist", saved)
        self.assertEqual(saved["splitWidth"], 560)
        self.assertFalse(saved["showDescription"])
        self.assertTrue(saved["showGenres"])
        self.assertFalse(saved["autoPlayTrailer"])
        self.assertEqual(saved["maxResolution"], 720)

        # Invalid or 'none' toggleShortcut falls back to 'r3' since shortcut is the only trigger
        clamped = await self.plugin.save_settings({
            "toggleShortcut": "none",
            "mediaCycleShortcut": "invalid",
            "splitWidth": 100,
        })
        self.assertEqual(clamped["toggleShortcut"], "r3")
        self.assertEqual(clamped["mediaCycleShortcut"], "l3")
        self.assertEqual(clamped["splitWidth"], 280)

        # Reload into a fresh Plugin instance to verify disk persistence
        reloaded_plugin = main.Plugin()
        await reloaded_plugin._main()
        try:
            reloaded = await reloaded_plugin.get_settings()
            self.assertEqual(reloaded["maxResolution"], 720)
            self.assertEqual(reloaded["splitWidth"], 280)
            self.assertFalse(reloaded["showDescription"])
            self.assertTrue(reloaded["showGenres"])
        finally:
            await reloaded_plugin._unload()

    async def test_legacy_settings_migrate_cleanly_to_v5(self) -> None:
        # Legacy v1/v3 settings with descriptionLines=0 and toggleShortcut="none"
        self.plugin.settings_file.write_text(
            '{"settingsVersion": 3, "enabled": true, "cardPosition": "over_card", "splitWidth": 460, "descriptionLines": 0, "toggleShortcut": "none"}',
            encoding="utf-8",
        )
        migrated_plugin = main.Plugin()
        await migrated_plugin._main()
        try:
            s = await migrated_plugin.get_settings()
            self.assertEqual(s["settingsVersion"], 5)
            self.assertEqual(s["splitWidth"], 380)
            self.assertFalse(s["showDescription"])
            self.assertEqual(s["toggleShortcut"], "r3")
            self.assertNotIn("cardPosition", s)
            self.assertNotIn("descriptionLines", s)
        finally:
            await migrated_plugin._unload()

        # Custom user splitWidth (e.g. 520) and non-zero descriptionLines are preserved
        self.plugin.settings_file.write_text(
            '{"settingsVersion": 3, "splitWidth": 520, "descriptionLines": 5, "toggleShortcut": "y"}',
            encoding="utf-8",
        )
        p2 = main.Plugin()
        await p2._main()
        try:
            s2 = await p2.get_settings()
            self.assertEqual(s2["settingsVersion"], 5)
            self.assertEqual(s2["splitWidth"], 520)
            self.assertTrue(s2["showDescription"])
            self.assertEqual(s2["toggleShortcut"], "y")
        finally:
            await p2._unload()

    async def test_playback_migration_and_reading_preferences(self):
        self.plugin.settings_file.write_text('{"settingsVersion":5,"autoPlayTrailer":false}')
        self.assertEqual(self.plugin._load_settings_from_disk()["playbackMode"], "screenshots")
        await self.plugin.save_settings({"playbackMode": "on_demand", "descriptionSpeed": 0,
                                         "reduceMotion": True, "cacheLimitMB": 64})
        saved = self.plugin._load_settings_from_disk()
        self.assertEqual(saved["playbackMode"], "on_demand")
        self.assertEqual(saved["descriptionSpeed"], 0)
        self.assertTrue(saved["reduceMotion"])
        self.assertEqual(saved["cacheLimitMB"], 64)
        invalid = await self.plugin.save_settings({"cacheLimitMB": -1, "descriptionSpeed": "fast"})
        self.assertEqual(invalid["cacheLimitMB"], 128)
        self.assertEqual(invalid["descriptionSpeed"], 18)

    async def test_preload_installed_games_offline_and_clear(self):
        sample = {"42": {"success": True, "data": {"name": "Sample"}}}
        with (
            patch.object(self.plugin, "_fetch_json_sync", return_value=sample),
            patch.object(self.plugin, "_fetch_header_sync", return_value=("image/jpeg", b"abc")) as art,
            patch.object(self.plugin, "_query_hltb_sync", return_value={"status": "ok", "mainHours": 7}),
        ):
            self.assertTrue(await self.plugin.start_preload([42, 42, 0, -1, 2500000000]))
            self.assertFalse(await self.plugin.start_preload([42]))
            await self.plugin._preload_task
            art.assert_called_once()
        stats = await self.plugin.get_cache_stats()
        self.assertEqual(stats["headers"], 1)
        self.assertEqual(stats["preload"], {"state": "finished", "total": 1, "processed": 1, "failed": 0})
        self.plugin._db_conn.execute("UPDATE game_previews SET fetched_at=0")
        self.plugin._db_conn.commit()
        with (
            patch.object(self.plugin, "_fetch_json_sync") as fetch,
            patch.object(self.plugin, "_fetch_header_sync") as art,
            patch.object(self.plugin, "_query_hltb_sync") as hltb,
        ):
            self.assertEqual((await self.plugin.get_preview_details(42, True, True))["title"], "Sample")
            self.assertEqual((await self.plugin.get_hltb_time(42, "Sample", True))["mainHours"], 7)
            self.assertTrue((await self.plugin.get_preview_details(43, True, True))["offline"])
            self.assertEqual((await self.plugin.get_hltb_time(43, "Missing", True))["status"], "not_found")
            self.assertEqual(await self.plugin.get_header_art(42, True), "data:image/jpeg;base64,YWJj")
            self.assertEqual(await self.plugin.get_header_art(42), "data:image/jpeg;base64,YWJj")
            await self.plugin.clear_cache()
            self.assertIsNone(await self.plugin.get_header_art(42, True))
            fetch.assert_not_called()
            art.assert_not_called()
            hltb.assert_not_called()

    async def test_preload_waits_only_between_games_that_needed_the_network(self):
        sample = {str(i): {"success": True, "data": {"name": f"Game {i}", "header_image": "art"}} for i in range(1, 7)}
        pauses = []
        real_sleep = asyncio.sleep

        async def sleep(seconds):
            pauses.append(seconds)
            await real_sleep(0)

        self.plugin.settings["showCompatibilityBadges"] = False
        with (
            patch.object(self.plugin, "_fetch_json_sync", side_effect=lambda url: sample if "appdetails" in url else {
                "response": {"store_items": [
                    {"appid": i, "reviews": {"summary_filtered": {"review_count": 1, "percent_positive": 90}}}
                    for i in range(1, 7)
                ]}}),
            patch.object(self.plugin, "_fetch_header_sync", return_value=("image/jpeg", b"abc")),
            patch.object(self.plugin, "_query_hltb_sync", return_value={"status": "ok", "mainHours": 7}),
            patch.object(main.asyncio, "sleep", sleep),
        ):
            await self.plugin.start_preload([1, 2, 3])
            await self.plugin._preload_task
            self.assertEqual(pauses, [0, 1, 1])
            pauses.clear()
            # Resuming passes saved games at once, then paces the new ones.
            await self.plugin.start_preload([1, 2, 3, 4, 5, 6])
            await self.plugin._preload_task
            self.assertEqual(pauses, [0, 0, 0, 0, 1, 1])
            pauses.clear()
            # A lookup skipped during a cooldown never reaches the network.
            for i in range(1, 4):
                saved, _ = self.plugin._read_cache(i)
                self.plugin._write_cache(i, {**saved, "reviewsReady": False}, False)
            self.plugin._reviews_rate_limit_until = main.time.time() + 60
            await self.plugin.start_preload([1, 2, 3])
            await self.plugin._preload_task
            self.assertEqual(pauses, [0, 0, 0])
        self.assertEqual(self.plugin._preload["processed"], 3)

    async def _restart_with(self, *, cache: bytes | None = None, settings: str | None = None) -> None:
        await self.plugin._unload()
        if cache is not None:
            self.plugin.db_path.write_bytes(cache)
        if settings is not None:
            self.plugin.settings_file.write_text(settings)
        self.plugin = main.Plugin()
        await self.plugin._main()

    async def test_a_damaged_cache_is_set_aside_at_startup(self):
        garbage = b"not a database" * 1000
        journal = self.plugin.db_path.with_name("preview_cache.db-journal")
        journal.write_bytes(b"old journal")
        await self._restart_with(cache=garbage)
        damaged = self.plugin.db_path.with_name("preview_cache.db.damaged")
        self.assertEqual(damaged.read_bytes(), garbage)
        self.assertFalse(journal.exists())
        self.plugin._write_cache(42, {"appId": 42, "status": "ok", "title": "New"}, False)
        self.assertEqual((await self.plugin.get_preview_details(42))["title"], "New")
        self.assertTrue(await self.plugin.clear_cache())
        self.assertFalse(damaged.exists())

    async def test_a_cache_damaged_past_its_header_recovers_when_used(self):
        for i in range(1, 200):
            self.plugin._write_cache(i, {"appId": i, "status": "ok", "title": "x" * 500}, False)
            self.plugin._write_hltb_cache(f"{i}:game", {"status": "ok", "gameName": "x" * 500}, False)
        data = self.plugin.db_path.read_bytes()
        broken = data[:4096 * 6] + b"\xff" * (len(data) - 4096 * 6)
        uses = {
            "preview": lambda: self.assertEqual(self.plugin._read_cache(150), (None, False)),
            "hltb": lambda: self.assertEqual(self.plugin._read_hltb_cache("150:game"), (None, False)),
            "write": lambda: self.plugin._write_cache(150, {"status": "ok"}, False),
        }
        for name, use in uses.items():
            with self.subTest(name):
                await self._restart_with(cache=broken)
                use()
                self.plugin._write_cache(7, {"appId": 7, "status": "ok", "title": "Saved"}, False)
                self.assertEqual((await self.plugin.get_preview_details(7))["title"], "Saved")
        await self._restart_with(cache=broken)
        self.assertTrue(await self.plugin.clear_cache())
        self.assertEqual((await self.plugin.get_cache_stats())["entries"], 0)

    async def test_cache_stats_do_not_mix_a_damaged_cache_with_its_replacement(self):
        for i in range(1, 20):
            self.plugin._write_cache(i, {"appId": i, "status": "ok"}, False)
        db = self.plugin._db_conn
        page_size = db.execute("PRAGMA page_size").fetchone()[0]
        pages = [page for (page,) in db.execute("SELECT rootpage FROM sqlite_master WHERE tbl_name = 'hltb_cache'")]
        broken = bytearray(self.plugin.db_path.read_bytes())
        for page in pages:
            broken[(page - 1) * page_size:page * page_size] = b"\xff" * page_size
        await self._restart_with(cache=bytes(broken))
        # The preview count can be read before the damage is found.
        self.assertEqual((await self.plugin.get_cache_stats())["entries"], 0)
        self.assertTrue(self.plugin._damaged_db_path().exists())

    async def test_other_cache_errors_do_not_discard_it(self):
        self.plugin._write_cache(42, {"appId": 42, "status": "ok", "title": "Kept"}, False)
        with self.assertRaises(main.sqlite3.OperationalError):
            with self.plugin._open_cache():
                raise main.sqlite3.OperationalError("database is locked")
        # SQLite reports a refused read with the same class as damage, but the file is healthy.
        self.plugin._db_conn.set_authorizer(lambda *_: main.sqlite3.SQLITE_DENY)
        with self.assertRaises(main.sqlite3.DatabaseError):
            self.plugin._read_cache(42)
        self.plugin._db_conn.set_authorizer(None)
        self.assertFalse(self.plugin._damaged_db_path().exists())
        self.assertEqual((await self.plugin.get_preview_details(42))["title"], "Kept")

    async def test_previews_load_without_a_cache_when_it_cannot_be_replaced(self):
        sample = {"42": {"success": True, "data": {"name": "Sample"}}}
        with patch.object(main.os, "replace", side_effect=OSError("read-only")):
            await self._restart_with(cache=b"not a database" * 1000)
        with patch.object(self.plugin, "_fetch_json_sync", return_value=sample):
            self.assertEqual((await self.plugin.get_preview_details(42))["title"], "Sample")

        # Clearing must not claim success while the damaged file is still there.
        with patch.object(main.Path, "unlink", side_effect=OSError("read-only")):
            self.assertFalse(await self.plugin.clear_cache())
        self.assertTrue(self.plugin.db_path.read_bytes().startswith(b"not a database"))
        # Once the folder is writable again, clearing brings the cache back.
        self.assertTrue(await self.plugin.clear_cache())
        self.plugin._write_cache(7, {"appId": 7, "status": "ok", "title": "Saved"}, False)
        self.assertEqual((await self.plugin.get_preview_details(7))["title"], "Saved")

    async def test_an_interrupted_cache_replacement_is_finished_at_the_next_start(self):
        garbage = b"not a database" * 1000
        journal = self.plugin.db_path.with_name("preview_cache.db-journal")
        unlink = Path.unlink

        def fail_on_journal(path, **kwargs):
            if path == journal:
                raise OSError("busy")
            unlink(path, **kwargs)

        await self.plugin._unload()
        journal.write_bytes(b"old journal")
        with patch.object(main.Path, "unlink", fail_on_journal):
            await self._restart_with(cache=garbage)
        # The damaged file stays put while its journal does, so it is still recognised as damaged.
        self.assertEqual(self.plugin.db_path.read_bytes(), garbage)
        await self._restart_with()
        self.assertFalse(journal.exists())
        self.plugin._write_cache(7, {"appId": 7, "status": "ok", "title": "Saved"}, False)
        self.assertEqual((await self.plugin.get_preview_details(7))["title"], "Saved")

    async def test_a_failed_new_cache_is_closed(self):
        opened = []
        connect = main.sqlite3.connect

        def track(*args, **kwargs):
            opened.append(connect(*args, **kwargs))
            return opened[-1]

        self.plugin._close_db_locked()
        with (patch.object(main.sqlite3, "connect", track),
              patch.object(self.plugin, "_trim_cache_locked", side_effect=main.sqlite3.OperationalError("full"))):
            with self.assertRaises(main.sqlite3.OperationalError):
                self.plugin._init_db()
        self.assertIsNone(self.plugin._db_conn)
        with self.assertRaises(main.sqlite3.ProgrammingError):
            opened[0].execute("SELECT 1")

    async def test_damaged_records_are_fetched_again(self):
        for record in (b'{"title": "\xff"}', b"[1]", b"null", b'{"title"'):
            with self.subTest(record):
                for table, key, value in (("game_previews", "app_id", 42), ("hltb_cache", "cache_key", "42:game")):
                    self.plugin._db_conn.execute(
                        f"INSERT OR REPLACE INTO {table} ({key}, data_json, fetched_at) VALUES (?, CAST(? AS TEXT), 1e12)",
                        (value, record))
                self.assertEqual(self.plugin._read_cache(42), (None, False))
                self.assertEqual(self.plugin._read_hltb_cache("42:game"), (None, False))
        with patch.object(self.plugin, "_fetch_json_sync",
                          return_value={"42": {"success": True, "data": {"name": "Sample"}}}):
            self.assertEqual((await self.plugin.get_preview_details(42))["title"], "Sample")
        self.assertEqual(self.plugin._read_cache(42)[0]["title"], "Sample")

    async def test_damaged_settings_are_kept_when_new_ones_are_saved(self):
        for index, text in enumerate(('{"splitWidth": 500, "enab', "[]", ""), 1):
            with self.subTest(text):
                await self._restart_with(settings=text)
                self.assertEqual(self.plugin.settings["hltbNonSteam"], False)
                await self.plugin.save_settings({"muteTrailer": False})
                kept = sorted(self.plugin.settings_file.parent.glob("settings.damaged-*.json"))
                self.assertEqual(len(kept), index)
                self.assertEqual(kept[-1].read_text(), text)
                self.assertFalse(self.plugin._load_settings_from_disk()["muteTrailer"])

    async def test_settings_that_cannot_be_read_are_not_overwritten(self):
        with patch("builtins.open", side_effect=PermissionError("denied")):
            await self._restart_with(settings='{"settingsVersion": 5, "splitWidth": 500, "hltbDisplay": "all"}')
            before = self.plugin.settings_file.stat().st_mtime_ns
            saved = await self.plugin.save_settings({"muteTrailer": False, "hltbDisplay": "off"})
            self.assertTrue(saved["saveFailed"])
            # Turning a lookup off still applies at once.
            self.assertEqual(self.plugin.settings["hltbDisplay"], "off")
            self.assertEqual(self.plugin.settings_file.stat().st_mtime_ns, before)
        # The frontend sends the change again. By then the file can be read, so both are kept.
        saved = await self.plugin.save_settings({"muteTrailer": False, "hltbDisplay": "off"})
        self.assertNotIn("saveFailed", saved)
        self.assertEqual((saved["splitWidth"], saved["muteTrailer"], saved["hltbDisplay"]), (500, False, "off"))
        self.assertEqual(self.plugin._load_settings_from_disk(), saved)

    async def test_damaged_settings_are_not_overwritten_until_a_copy_is_kept(self):
        text = '{"splitWidth": 500, "enab'
        with patch.object(main.os, "replace", side_effect=OSError("busy")):
            await self._restart_with(settings=text)
            self.assertTrue((await self.plugin.save_settings({"muteTrailer": False}))["saveFailed"])
        self.assertEqual(self.plugin.settings_file.read_text(), text)
        self.assertNotIn("saveFailed", await self.plugin.save_settings({"muteTrailer": False}))
        (kept,) = self.plugin.settings_file.parent.glob("settings.damaged-*.json")
        self.assertEqual(kept.read_text(), text)

    async def test_stop_preload_and_rate_limit(self):
        await self.plugin.start_preload([1, 2])
        await self.plugin.stop_preload()
        self.assertEqual(self.plugin._preload["state"], "stopped")
        with patch.object(self.plugin, "_fetch_json_sync", side_effect=main.RateLimitError()) as fetch:
            await self.plugin.start_preload([3, 4])
            await self.plugin._preload_task
            self.assertEqual(self.plugin._preload["state"], "rate_limited")
            fetch.assert_called_once()

    async def test_cache_limit_evicts_old_headers_and_preserves_metadata(self):
        self.plugin._write_cache(42, {"status": "ok", "title": "Kept"}, False)
        db = self.plugin._db_conn
        db.executemany("INSERT INTO headers VALUES (?, 'url', 'image/jpeg', zeroblob(524288), ?)",
                       [(i, i) for i in range(65)])
        db.commit()
        await self.plugin.save_settings({"cacheLimitMB": 32})
        self.assertLessEqual((await self.plugin.get_cache_stats())["sizeBytes"], 32 * 1024 * 1024)
        self.assertIsNone(await self.plugin.get_header_art(1, True))
        self.assertIsNotNone(await self.plugin.get_header_art(64, True))
        self.assertEqual((await self.plugin.get_preview_details(42))["title"], "Kept")

    async def test_network_errors_expire_in_one_minute(self):
        with patch.object(self.plugin, "_fetch_json_sync", side_effect=OSError("offline")) as fetch:
            self.assertTrue((await self.plugin.get_preview_details(42))["offline"])
            await self.plugin.get_preview_details(42)
            fetch.assert_called_once()
            self.plugin._db_conn.execute("UPDATE game_previews SET fetched_at=fetched_at-61")
            self.plugin._db_conn.commit()
            await self.plugin.get_preview_details(42)
            self.assertEqual(fetch.call_count, 2)

    async def test_non_steam_app_id_short_circuits(self) -> None:
        res = await self.plugin.get_game_preview(2500000000)
        self.assertEqual(res["status"], "non_steam")

    async def test_cache_hit_stats_and_clear(self) -> None:
        sample_details = {
            "413150": {
                "success": True,
                "data": {
                    "name": "Stardew Valley",
                    "short_description": "You've inherited your grandfather's old farm plot.",
                    "genres": [{"description": "RPG"}, {"description": "Simulation"}],
                    "release_date": {"coming_soon": False, "date": "Feb 26, 2016"},
                    "movies": [
                        {
                            "name": "Trailer",
                            "highlight": True,
                            "mp4": {"480": "https://cdn.example/stardew_480.mp4"},
                        }
                    ],
                },
            }
        }
        sample_reviews = {
            "success": 1,
            "query_summary": {
                "review_score_desc": "Overwhelmingly Positive",
                "total_positive": 98,
                "total_negative": 2,
                "total_reviews": 100,
            },
        }

        call_count = 0

        def fake_fetch(url: str):
            nonlocal call_count
            call_count += 1
            if "appdetails" in url:
                return sample_details
            if "protondb" in url:
                return {"tier": "platinum"}
            return sample_reviews

        with patch.object(self.plugin, "_fetch_json_sync", side_effect=fake_fetch):
            first = await self.plugin.get_game_preview(413150)
            self.assertEqual(first["status"], "ok")
            self.assertFalse(first["cached"])
            self.assertEqual(first["protondbTier"], "platinum")
            self.assertEqual(call_count, 3)

            # Second call should come directly from SQLite cache
            second = await self.plugin.get_game_preview(413150)
            self.assertEqual(second["title"], "Stardew Valley")
            self.assertEqual(second["protondbTier"], "platinum")
            self.assertTrue(second["cached"])
            self.assertEqual(call_count, 3)

        stats = await self.plugin.get_cache_stats()
        self.assertEqual(stats["entries"], 1)
        self.assertEqual(stats["errors"], 0)
        self.assertGreater(stats["sizeBytes"], 0)

        cleared = await self.plugin.clear_cache()
        self.assertTrue(cleared)
        stats_after = await self.plugin.get_cache_stats()
        self.assertEqual(stats_after["entries"], 0)

    async def test_progressive_preview_and_independent_extras(self) -> None:
        details = {"10": {"success": True, "data": {
            "name": "Game", "movies": [{"hls_h264": "sample.m3u8"}],
            "recommendations": {"total": 123},
        }}}
        with patch.object(self.plugin, "_fetch_json_sync", return_value=details) as fetch:
            preview = await self.plugin.get_preview_details(10)
            self.assertEqual(preview["trailer"]["hlsUrl"], "sample.m3u8")
            fetch.assert_called_once()
        stamp = self.plugin._db_conn.execute("SELECT fetched_at FROM game_previews").fetchone()

        started, release = threading.Event(), threading.Event()

        def slow_proton(_):
            started.set()
            release.wait(5)
            return {"tier": "gold"}

        with (
            patch.object(self.plugin, "_fetch_protondb_sync", side_effect=slow_proton) as proton,
            patch.object(self.plugin, "_fetch_store_browse_reviews_sync", return_value={
                "response": {"store_items": [{"appid": 10, "platforms": {"steam_deck_compat_category": 3}}]}
            }) as reviews,
        ):
            self.plugin.settings["showCompatibilityBadges"] = False
            self.assertEqual(await self.plugin.get_preview_extra(10, "protondb"), {})
            proton.assert_not_called()
            self.plugin.settings["showCompatibilityBadges"] = True
            tasks = [asyncio.create_task(self.plugin.get_preview_extra(10, "protondb")) for _ in range(2)]
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                patch_data = await self.plugin.get_preview_extra(10, "reviews")
                self.assertEqual(patch_data["deckCategory"], 3)
                self.assertFalse(tasks[0].done())
                self.assertEqual((await self.plugin.get_preview_details(10))["totalReviews"], 123)
            finally:
                release.set()
                await asyncio.gather(*tasks)
            cached = await self.plugin.get_game_preview(10)
            self.assertEqual(cached["protondbTier"], "gold")
            self.assertEqual(cached["deckCategory"], 3)
            self.assertEqual(cached["totalReviews"], 123)
            self.assertTrue(cached["cached"])
            proton.assert_called_once()
            reviews.assert_called_once()
            self.assertEqual(stamp, self.plugin._db_conn.execute("SELECT fetched_at FROM game_previews").fetchone())

    async def test_stale_preview_is_immediate_and_refresh_is_shared(self) -> None:
        self.plugin._write_cache(42, {"status": "ok", "appId": 42, "title": "Old"}, False)
        self.plugin._db_conn.execute("UPDATE game_previews SET fetched_at = 0")
        self.plugin._db_conn.commit()
        with patch.object(self.plugin, "_fetch_json_sync", return_value={
            "42": {"success": True, "data": {"name": "New"}}
        }) as fetch:
            stale = await self.plugin.get_preview_details(42)
            self.assertEqual(stale["title"], "Old")
            self.assertTrue(stale["stale"])
            fetch.assert_not_called()
            refreshed = await asyncio.gather(*(self.plugin.get_preview_details(42, False) for _ in range(3)))
            self.assertTrue(all(item["title"] == "New" for item in refreshed))
            fetch.assert_called_once()
            self.assertNotIn("stale", await self.plugin.get_preview_details(42))

    async def test_extra_cannot_overwrite_new_cache_after_clear(self) -> None:
        self.plugin._write_cache(10, {"status": "ok", "appId": 10}, False)
        started, release = threading.Event(), threading.Event()

        def slow_fetch(_):
            started.set()
            release.wait(5)
            return {"tier": "silver"}

        with patch.object(self.plugin, "_fetch_protondb_sync", side_effect=slow_fetch):
            task = asyncio.create_task(self.plugin.get_preview_extra(10, "protondb"))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                await self.plugin.clear_cache()
                self.plugin._write_cache(10, {"status": "ok", "appId": 10}, False)
            finally:
                release.set()
            self.assertEqual(await task, {})
            self.assertNotIn("protondbTier", await self.plugin.get_preview_details(10))

    async def test_old_complete_previews_avoid_duplicate_requests_and_survive_offline(self) -> None:
        self.plugin._write_cache(10, {
            "status": "ok", "appId": 10, "title": "Cached",
            "reviewScoreDesc": "Positive", "protondbTier": "gold",
        }, False)
        with patch.object(self.plugin, "_fetch_json_sync", side_effect=OSError("offline")) as fetch:
            cached = await self.plugin.get_game_preview(10)
            self.assertTrue(cached["reviewsReady"])
            self.assertTrue(cached["protondbReady"])
            fetch.assert_not_called()
            self.plugin._db_conn.execute("UPDATE game_previews SET fetched_at = 0")
            self.plugin._db_conn.commit()
            fallback = await self.plugin.get_preview_details(10, False)
            self.assertTrue(fallback["stale"])
            self.assertEqual(fallback["title"], "Cached")
            fetch.assert_called_once()

    async def test_rate_limit_429_triggers_cooldown(self) -> None:
        def raise_429(_url: str):
            raise main.RateLimitError("HTTP 429")

        with patch.object(self.plugin, "_fetch_json_sync", side_effect=raise_429):
            res = await self.plugin.get_game_preview(620)
            self.assertEqual(res["status"], "rate_limited")
            self.assertGreater(self.plugin._rate_limit_until, 0)

    async def test_reviews_rate_limit_preserves_preview_and_uses_independent_cooldown(self) -> None:
        reviews_calls = 0

        def fake_fetch(url: str):
            nonlocal reviews_calls
            if "IStoreBrowseService" in url:
                reviews_calls += 1
                raise main.RateLimitError("HTTP 429 on reviews")
            if "protondb" in url:
                return {"tier": "gold"}
            if "appids=413150" in url:
                return {
                    "413150": {
                        "success": True,
                        "data": {
                            "name": "Stardew Valley",
                            "short_description": "Farm life",
                            "header_image": "https://cdn.example/stardew.jpg",
                            "movies": [
                                {
                                    "name": "Trailer",
                                    "highlight": True,
                                    "mp4": {"480": "https://cdn.example/stardew_480.mp4"},
                                }
                            ],
                        },
                    }
                }
            if "appids=620" in url:
                return {
                    "620": {
                        "success": True,
                        "data": {
                            "name": "Portal 2",
                            "short_description": "Think with portals.",
                            "header_image": "https://cdn.example/portal2.jpg",
                        },
                    }
                }
            raise AssertionError(f"Unexpected URL: {url}")

        with patch.object(self.plugin, "_fetch_json_sync", side_effect=fake_fetch):
            first = await self.plugin.get_game_preview(413150)
            self.assertEqual(first["status"], "ok")
            self.assertEqual(first["title"], "Stardew Valley")
            self.assertEqual(first["headerImage"], "https://cdn.example/stardew.jpg")
            self.assertIsNotNone(first["trailer"])
            self.assertIsNone(first["reviewScoreDesc"])
            self.assertEqual(first["protondbTier"], "gold")
            self.assertEqual(self.plugin._rate_limit_until, 0.0)
            self.assertGreater(self.plugin._reviews_rate_limit_until, 0.0)
            self.assertEqual(reviews_calls, 1)

            # Subsequent uncached app should still load details and skip the cooled-down reviews endpoint
            second = await self.plugin.get_game_preview(620)
            self.assertEqual(second["status"], "ok")
            self.assertEqual(second["title"], "Portal 2")
            self.assertEqual(reviews_calls, 1)

    async def test_clear_cache_prevents_inflight_repopulation(self) -> None:
        preview_started = threading.Event()
        hltb_started = threading.Event()
        release_fetches = threading.Event()

        def blocking_preview_fetch(url: str):
            if "appdetails" in url:
                preview_started.set()
                release_fetches.wait(timeout=5)
                return {
                    "413150": {
                        "success": True,
                        "data": {
                            "name": "Stardew Valley",
                            "short_description": "Farm life",
                        },
                    }
                }
            if "protondb" in url:
                return {"tier": "platinum"}
            return {"response": {"store_items": []}}

        def blocking_hltb_fetch(_app_id: int, _name: str):
            hltb_started.set()
            release_fetches.wait(timeout=5)
            return {
                "status": "ok",
                "gameName": "Stardew Valley",
                "mainHours": 53.0,
                "mainExtraHours": 97.0,
                "completionistHours": 165.0,
                "allStylesHours": 93.0,
                "cached": False,
            }

        with (
            patch.object(self.plugin, "_fetch_json_sync", side_effect=blocking_preview_fetch),
            patch.object(self.plugin, "_query_hltb_sync", side_effect=blocking_hltb_fetch),
        ):
            preview_task = asyncio.create_task(self.plugin.get_game_preview(413150))
            hltb_task = asyncio.create_task(
                self.plugin.get_hltb_time(413150, "Stardew Valley")
            )

            await asyncio.to_thread(preview_started.wait, 5)
            await asyncio.to_thread(hltb_started.wait, 5)

            cleared = await self.plugin.clear_cache()
            self.assertTrue(cleared)

            release_fetches.set()
            await asyncio.gather(preview_task, hltb_task)

        stats = await self.plugin.get_cache_stats()
        self.assertEqual(stats["entries"], 0)

    async def test_recommendations_fallback_and_schema_version_staleness(self) -> None:
        details_with_recs = {
            "242760": {
                "success": True,
                "data": {
                    "name": "The Forest",
                    "short_description": "Survive in a mysterious forest.",
                    "recommendations": {"total": 485000},
                },
            }
        }
        parsed = main.parse_steam_responses(242760, details_with_recs, None)
        self.assertEqual(parsed["totalReviews"], 485000)
        self.assertIsNone(parsed["reviewScoreDesc"])

        # Simulate an old schema v1 entry in SQLite without schemaVersion
        assert self.plugin._db_conn is not None
        self.plugin._db_conn.execute(
            "INSERT INTO game_previews (app_id, data_json, fetched_at, is_error) VALUES (?, ?, ?, ?)",
            (242760, '{"appId": 242760, "status": "ok", "title": "Old"}', 9999999999.0, 0),
        )
        self.plugin._db_conn.commit()

        data, is_fresh = self.plugin._read_cache(242760)
        self.assertIsNotNone(data)
        self.assertFalse(is_fresh)

    def _save_and_expire(self, app_id: int, data: dict) -> None:
        self.plugin._write_cache(app_id, {"appId": app_id, "status": "ok", **data}, False)
        self.plugin._db_conn.execute("UPDATE game_previews SET fetched_at = 0 WHERE app_id = ?", (app_id,))

    async def test_unusable_or_delisted_refresh_keeps_saved_details(self) -> None:
        replies = {
            "empty object": {}, "null": None, "list": [],
            "empty data": {"42": {"success": True, "data": {}}},
            "no data": {"42": {"success": True}},
            "another app": {"41": {"success": True, "data": {"name": "Other"}}},
            "no longer listed": {"42": {"success": False}},
        }
        for name, reply in replies.items():
            with self.subTest(name):
                self._save_and_expire(42, {"title": "Saved", "shortDescription": "Keep me"})
                with patch.object(self.plugin, "_fetch_json_sync", return_value=reply) as fetch:
                    refreshed = await self.plugin.get_preview_details(42, False)
                    fetch.assert_called_once()
                self.assertEqual(refreshed["status"], "ok")
                self.assertTrue(refreshed["stale"])
                offline = await self.plugin.get_preview_details(42, cache_only=True)
                self.assertEqual(offline["shortDescription"], "Keep me")

        # Without saved details, an unusable reply is retried soon instead of meaning "not on the store".
        with patch.object(self.plugin, "_fetch_json_sync", return_value={}):
            self.assertEqual((await self.plugin.get_preview_details(43))["status"], "error")
        with patch.object(self.plugin, "_fetch_json_sync", return_value={"44": {"success": False}}):
            self.assertEqual((await self.plugin.get_preview_details(44))["status"], "not_found")

    async def test_delisted_app_keeps_saved_details_without_asking_steam_each_time(self) -> None:
        self._save_and_expire(42, {"title": "Saved", "shortDescription": "Keep me"})
        with patch.object(self.plugin, "_fetch_json_sync", return_value={"42": {"success": False}}) as fetch:
            for _ in range(3):
                self.assertEqual((await self.plugin.get_preview_details(42, False))["title"], "Saved")
            fetch.assert_called_once()
            # After the error cooldown Steam is asked again, and the saved details still stay.
            self.plugin._db_conn.execute(
                "UPDATE game_previews SET fetched_at = fetched_at - ? WHERE app_id = 42",
                (main.ERROR_CACHE_TTL_SECONDS + 1,),
            )
            self.assertEqual((await self.plugin.get_preview_details(42, False))["shortDescription"], "Keep me")
            self.assertEqual(fetch.call_count, 2)

    async def test_new_details_keep_saved_extras_until_their_lookups_succeed(self) -> None:
        self._save_and_expire(42, {
            "title": "Old", "reviewScoreDesc": "Very Positive", "reviewPercent": 88, "totalReviews": 100,
            "deckCategory": 2, "protondbTier": "gold", "recentReviewPercent": 70,
            "reviewsReady": True, "protondbReady": True, "recentReady": True,
        })

        def fetch(url):
            if "appdetails" in url:
                return {"42": {"success": True, "data": {"name": "New"}}}
            raise OSError("offline")

        with patch.object(self.plugin, "_fetch_json_sync", side_effect=fetch):
            fresh = await self.plugin.get_preview_details(42, False)
            self.assertEqual(fresh["title"], "New")
            for kind in main.EXTRA_FIELDS:
                # Each one is looked up again, and the lookup fails.
                self.assertFalse(fresh[kind + "Ready"])
                self.assertEqual(await self.plugin.get_preview_extra(42, kind), {})

        offline = await self.plugin.get_preview_details(42, cache_only=True)
        self.assertEqual(offline["title"], "New")
        self.assertEqual(
            [offline[key] for key in ("reviewScoreDesc", "reviewPercent", "totalReviews", "deckCategory",
                                      "protondbTier", "recentReviewPercent")],
            ["Very Positive", 88, 100, 2, "gold", 70],
        )

        reviews = {"response": {"store_items": [{"appid": 42, "platforms": {"steam_deck_compat_category": 3},
                                                  "reviews": {"summary_filtered": {
                                                      "review_count": 50, "percent_positive": 96,
                                                      "review_score_label": "Overwhelmingly Positive"}}}]}}
        with patch.object(self.plugin, "_fetch_store_browse_reviews_sync", return_value=reviews):
            self.assertEqual((await self.plugin.get_preview_extra(42, "reviews"))["reviewPercent"], 96)
        current = await self.plugin.get_preview_details(42)
        self.assertTrue(current["reviewsReady"])
        self.assertEqual((current["reviewPercent"], current["deckCategory"]), (96, 3))

    async def test_zero_percent_reviews_survive_failed_refresh(self) -> None:
        self._save_and_expire(42, {
            "reviewPercent": 0, "totalReviews": 12, "reviewScoreDesc": "Negative",
            "recentReviewPercent": 0,
        })
        details = {"42": {"success": True, "data": {"name": "New"}}}
        with patch.object(self.plugin, "_fetch_json_sync", side_effect=[details, OSError(), OSError()]):
            self.assertEqual((await self.plugin.get_preview_details(42, False))["title"], "New")
            for kind in ("reviews", "recent"):
                self.assertEqual(await self.plugin.get_preview_extra(42, kind), {})

        saved = await self.plugin.get_preview_details(42, cache_only=True)
        self.assertEqual((saved["reviewPercent"], saved["totalReviews"]), (0, 12))
        self.assertEqual(saved["recentReviewPercent"], 0)

    async def test_failed_store_item_preserves_saved_ratings_until_retry(self) -> None:
        ratings = {"reviewScoreDesc": "Very Positive", "reviewPercent": 88,
                   "totalReviews": 100, "deckCategory": 2}
        self._save_and_expire(42, {"title": "Saved", **ratings, "reviewsReady": True})
        details = {"42": {"success": True, "data": {"name": "Game"}}}
        with patch.object(self.plugin, "_fetch_json_sync", return_value=details):
            await self.plugin.get_preview_details(42, False)

        # GetItems can echo the requested ID even when the item failed with Access Denied.
        denied = {"response": {"store_items": [{"id": 42, "appid": 0, "success": 15}]}}
        success = {"response": {"store_items": [{"id": 42, "success": 1, "reviews": {
            "summary_filtered": {"review_count": 125, "percent_positive": 90}}}]}}
        with patch.object(self.plugin, "_fetch_store_browse_reviews_sync", side_effect=[denied, success]):
            self.assertEqual(await self.plugin.get_preview_extra(42, "reviews"), {})
            cached = await self.plugin.get_preview_details(42, cache_only=True)
            self.assertFalse(cached["reviewsReady"])
            self.assertEqual({key: cached[key] for key in ratings}, ratings)
            updated = await self.plugin.get_preview_extra(42, "reviews")
            self.assertTrue(updated["reviewsReady"])
            self.assertEqual(updated["reviewPercent"], 90)

    async def test_extras_ignore_empty_replies_and_replies_for_other_apps(self) -> None:
        self.plugin._write_cache(52, {"appId": 52, "status": "ok", "title": "Game"}, False)
        other_app = {"response": {"store_items": [{"appid": 53, "id": 53, "reviews": {"summary_filtered": {
            "review_count": 100, "percent_positive": 88, "review_score_label": "Very Positive"}}}]}}
        self.assertIsNone(main.parse_store_ratings(52, other_app)["reviewPercent"])
        for reply in ({}, None, {"response": {}}, {"response": {"store_items": []}}, other_app):
            with patch.object(self.plugin, "_fetch_store_browse_reviews_sync", return_value=reply):
                self.assertEqual(await self.plugin.get_preview_extra(52, "reviews"), {})
        for reply in ({}, None, {"reports": 0}):
            with patch.object(self.plugin, "_fetch_protondb_sync", return_value=reply):
                self.assertEqual(await self.plugin.get_preview_extra(52, "protondb"), {})
        saved = await self.plugin.get_preview_details(52)
        self.assertFalse(saved["reviewsReady"])
        self.assertFalse(saved["protondbReady"])

        # A reply about the app counts even when it has no reviews or tier yet.
        with patch.object(self.plugin, "_fetch_store_browse_reviews_sync",
                          return_value={"response": {"store_items": [{"id": 52}]}}):
            self.assertTrue((await self.plugin.get_preview_extra(52, "reviews"))["reviewsReady"])
        with patch.object(self.plugin, "_fetch_protondb_sync", return_value={"tier": "pending"}):
            self.assertEqual(await self.plugin.get_preview_extra(52, "protondb"),
                             {"protondbTier": None, "protondbReady": True})

    async def test_failed_settings_write_keeps_the_previous_file(self) -> None:
        await self.plugin.save_settings({"reduceMotion": True})
        settings_file = self.plugin.settings_file
        settings_file.chmod(0o640)
        before = settings_file.read_bytes()
        with patch.object(main.json, "dump", side_effect=OSError("disk full")):
            returned = await self.plugin.save_settings({"showGenres": True})
        self.assertFalse(returned["showGenres"])
        self.assertTrue(returned["saveFailed"])
        self.assertEqual(settings_file.read_bytes(), before)
        self.assertTrue(self.plugin._load_settings_from_disk()["reduceMotion"])
        self.assertEqual(list(settings_file.parent.iterdir()), [settings_file])

        # A malformed value is refused without an exception reaching the frontend.
        self.assertEqual((await self.plugin.save_settings({"splitWidth": "wide"}))["splitWidth"], 380)
        saved = await self.plugin.save_settings({"showGenres": True})
        self.assertTrue(saved["showGenres"])
        self.assertTrue(saved["reduceMotion"])
        self.assertEqual(settings_file.stat().st_mode & 0o777, 0o640)
        self.assertEqual(list(settings_file.parent.iterdir()), [settings_file])

    async def test_failed_opt_out_blocks_lookups_until_saved(self) -> None:
        await self.plugin.save_settings({"hltbNonSteam": True})
        for change, app_id in (({"hltbNonSteam": False}, 3012345678), ({"hltbDisplay": "off"}, 42)):
            with patch.object(main, "write_json_atomic", side_effect=OSError("disk full")):
                failed = await self.plugin.save_settings(change)
            with patch.object(self.plugin, "_query_hltb_sync") as query:
                self.assertEqual((await self.plugin.get_hltb_time(app_id, "Sample"))["status"], "disabled")
                query.assert_not_called()
            self.assertTrue(failed["saveFailed"])
            self.assertNotIn("saveFailed", await self.plugin.save_settings(change))
            self.assertEqual(self.plugin._load_settings_from_disk(), await self.plugin.get_settings())

    async def test_reconnecting_retries_failed_lookups_but_keeps_rate_limits(self) -> None:
        details = {"61": {"success": True, "data": {"name": "Back online"}}}
        with patch.object(self.plugin, "_fetch_json_sync", side_effect=[OSError("offline"), details]) as fetch:
            self.assertTrue((await self.plugin.get_preview_details(61))["offline"])
            self.assertEqual((await self.plugin.get_preview_details(61))["status"], "error")
            self.assertEqual(fetch.call_count, 1)
            await self.plugin.connection_restored()
            self.assertEqual((await self.plugin.get_preview_details(61))["title"], "Back online")
            self.assertEqual(fetch.call_count, 2)

        found = {"data": [{"game_name": "Sample", "comp_main": 36000}]}
        with (
            patch.object(self.plugin, "_discover_hltb_config_sync", return_value=("https://example.invalid", None)),
            patch.object(self.plugin, "_post_json_sync", side_effect=[OSError("offline"), found]) as post,
        ):
            for _ in range(2):
                self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["status"], "error")
            self.assertEqual(post.call_count, 1)
            await self.plugin.connection_restored()
            self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["mainHours"], 10.0)

        # Steam's cooldown after HTTP 429 still applies.
        with patch.object(self.plugin, "_fetch_json_sync", side_effect=main.RateLimitError()) as fetch:
            self.assertEqual((await self.plugin.get_preview_details(62))["status"], "rate_limited")
            await self.plugin.connection_restored()
            self.assertEqual((await self.plugin.get_preview_details(63))["status"], "rate_limited")
            fetch.assert_called_once()

    async def test_reconnect_retries_pending_lookups_and_ignores_late_failures(self) -> None:
        await self._check_late_lookup_results(OSError("offline"), OSError("offline"))

    async def test_reconnect_ignores_late_misses_with_and_without_saved_data(self) -> None:
        for saved in (False, True):
            with self.subTest(saved=saved):
                await self.plugin.clear_cache()
                if saved:
                    self._save_and_expire(42, {"title": "Old"})
                    old = main.parse_hltb_entry({"game_name": "Sample", "comp_main": 7200})
                    self.plugin._write_hltb_cache("42:sample", old, False)
                    self.plugin._db_conn.execute("UPDATE hltb_cache SET fetched_at = 0")
                await self._check_late_lookup_results({"42": {"success": False}}, main.parse_hltb_entry(None))

    async def _check_late_lookup_results(self, steam_reply, hltb_reply) -> None:
        steam_started, hltb_started, release = threading.Event(), threading.Event(), threading.Event()

        def fail_first(started, reply, late):
            def fetch(*args):
                if started.is_set():
                    return reply
                started.set()
                release.wait(5)
                if isinstance(late, Exception):
                    raise late
                return late
            return fetch

        def lookups():
            return asyncio.gather(self.plugin.get_preview_details(42, False), self.plugin.get_hltb_time(42, "Sample"))

        details = {"42": {"success": True, "data": {"name": "Sample"}}}
        times = main.parse_hltb_entry({"game_name": "Sample", "comp_main": 3600})
        with (
            patch.object(self.plugin, "_fetch_json_sync", side_effect=fail_first(steam_started, details, steam_reply)) as steam,
            patch.object(self.plugin, "_query_hltb_sync", side_effect=fail_first(hltb_started, times, hltb_reply)) as hltb,
        ):
            original = lookups()
            try:
                for started in (steam_started, hltb_started):
                    self.assertTrue(await asyncio.to_thread(started.wait, 2))
                await self.plugin.connection_restored()
                # Both new lookups must finish while the old requests are still blocked.
                refreshed = await asyncio.wait_for(lookups(), timeout=2)
                self.assertEqual([r["status"] for r in refreshed], ["ok", "ok"])
            finally:
                release.set()
                await original

            cached = await lookups()
            self.assertEqual([r["status"] for r in cached], ["ok", "ok"])
            self.assertEqual((cached[0]["title"], cached[1]["mainHours"]), ("Sample", 1.0))
            self.assertTrue(all(r["cached"] for r in cached))
            self.assertEqual((steam.call_count, hltb.call_count), (2, 2))


    async def test_reconnect_keeps_newer_protondb_rating(self) -> None:
        self.plugin._write_cache(42, {"appId": 42, "status": "ok"}, False)
        started, release = threading.Event(), threading.Event()

        def fetch(app_id):
            if started.is_set():
                return {"tier": "gold"}
            started.set()
            release.wait(5)
            return {"tier": "silver"}

        with patch.object(self.plugin, "_fetch_protondb_sync", side_effect=fetch):
            first = asyncio.create_task(self.plugin.get_preview_extra(42, "protondb"))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                await self.plugin.connection_restored()
                newer = await self.plugin.get_preview_extra(42, "protondb")
            finally:
                release.set()
                earlier = await first
            self.assertEqual(earlier, newer)
            cached = await self.plugin.get_preview_details(42, cache_only=True)
            self.assertEqual(cached["protondbTier"], "gold")

    async def test_reconnect_prefers_newer_success_over_late_success(self) -> None:
        await self._check_late_lookup_results(
            {"42": {"success": True, "data": {"name": "Earlier"}}},
            main.parse_hltb_entry({"game_name": "Sample", "comp_main": 7200}),
        )

    async def test_reconnect_failure_keeps_success_saved_while_retry_was_running(self) -> None:
        for miss in (False, True):
            with self.subTest(miss=miss):
                await self.plugin.clear_cache()
                started = [threading.Event() for _ in range(4)]
                release = [threading.Event(), threading.Event()]

                def fetch(first, success, missing):
                    def run(*args):
                        retry = int(started[first].is_set())
                        started[first + retry].set()
                        release[retry].wait(5)
                        if not retry:
                            return success
                        if miss:
                            return missing
                        raise OSError("offline")
                    return run

                def lookups():
                    return asyncio.gather(self.plugin.get_preview_details(42, False),
                                          self.plugin.get_hltb_time(42, "Sample"))

                steam = fetch(0, {"42": {"success": True, "data": {"name": "Sample"}}},
                              {"42": {"success": False}})
                times = fetch(2, main.parse_hltb_entry({"comp_main": 3600}), main.parse_hltb_entry(None))
                with (patch.object(self.plugin, "_fetch_json_sync", side_effect=steam),
                      patch.object(self.plugin, "_query_hltb_sync", side_effect=times)):
                    pending = []
                    try:
                        for index in range(2):
                            if index:
                                await self.plugin.connection_restored()
                            pending.append(lookups())
                            for event in (started[index], started[index + 2]):
                                self.assertTrue(await asyncio.to_thread(event.wait, 2))
                        release[0].set()
                        await pending[0]
                    finally:
                        for event in release:
                            event.set()
                        await asyncio.gather(*pending)
                    for preview, hltb in (pending[1].result(), await lookups()):
                        self.assertEqual((preview["title"], hltb["mainHours"]), ("Sample", 1.0))

    async def test_reconnect_keeps_results_of_requests_already_running(self) -> None:
        started, release = threading.Event(), threading.Event()
        details = {"42": {"success": True, "data": {"name": "Sample"}}}
        protondb = {"tier": "gold"}

        def fetch(url):
            if "appdetails" in url:
                started.set()
                release.wait(5)
                return details
            return protondb

        with (
            patch.object(self.plugin, "_fetch_json_sync", side_effect=fetch),
            patch.object(self.plugin, "_fetch_protondb_sync", return_value=protondb),
            patch.object(self.plugin, "_fetch_store_browse_reviews_sync", side_effect=OSError("offline")),
        ):
            task = asyncio.create_task(self.plugin.get_game_preview(42))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                # The network flapping (offline, then online) must not throw the answer away.
                await self.plugin.connection_restored()
            finally:
                release.set()
            result = await task
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["protondbTier"], "gold")
        cached = await self.plugin.get_preview_details(42, cache_only=True)
        self.assertEqual(cached["title"], "Sample")
        self.assertTrue(cached["cached"])
        self.assertTrue(cached["protondbReady"])


class TestHltbSupport(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        install_mock_decky(
            settings_dir=str(Path(self.tmp.name) / "settings"),
            runtime_dir=str(Path(self.tmp.name) / "runtime"),
        )
        self.plugin = main.Plugin()
        await self.plugin._main()

    async def asyncTearDown(self) -> None:
        await self.plugin._unload()
        self.tmp.cleanup()

    def test_normalize_and_select_best_hltb_match(self) -> None:
        self.assertEqual(main.normalize_game_title("ELDEN RING™: Deluxe!"), "elden ring deluxe")

        results = [
            {
                "game_name": "Elden Ring Shadow of the Erdtree",
                "profile_steam": 2778580,
                "comp_main": 90000,
            },
            {
                "game_name": "Elden Ring",
                "profile_steam": 1245620,
                "comp_main": 216000,
                "comp_plus": 360000,
                "comp_100": 486000,
            },
        ]
        matched = main.select_best_hltb_match(results, 1245620, "ELDEN RING")
        assert matched is not None
        self.assertEqual(matched["game_name"], "Elden Ring")

        parsed = main.parse_hltb_entry(matched)
        self.assertEqual(parsed["status"], "ok")
        self.assertEqual(parsed["mainHours"], 60.0)
        self.assertEqual(parsed["mainExtraHours"], 100.0)
        self.assertEqual(parsed["completionistHours"], 135.0)

    async def test_cold_hltb_lookups_share_setup(self) -> None:
        def fake_text(url, headers=None):
            if url.endswith(".js"):
                return '"/api/search/site/init"'
            if "/init?" in url:
                return '{"token":"sample"}'
            return '<script src="/_next/static/chunks/layout.js">'

        with (
            patch.object(self.plugin, "_fetch_text_sync", side_effect=fake_text) as get,
            patch.object(self.plugin, "_post_json_sync", return_value={"data": []}) as post,
        ):
            await asyncio.gather(*(self.plugin.get_hltb_time(n, f"Game {n}") for n in range(1, 7)))
            self.assertEqual(get.call_count, 3)
            self.assertEqual(post.call_count, 6)

    async def test_hltb_cache_and_settings_validation(self) -> None:
        saved = await self.plugin.save_settings({"hltbDisplay": "completionist"})
        self.assertEqual(saved["hltbDisplay"], "completionist")
        invalid = await self.plugin.save_settings({"hltbDisplay": "bogus"})
        self.assertEqual(invalid["hltbDisplay"], "main")

        calls = 0

        def fake_hltb(_app_id: int, _name: str):
            nonlocal calls
            calls += 1
            return {
                "status": "ok",
                "gameName": "Hades",
                "mainHours": 22.5,
                "mainExtraHours": 49.0,
                "completionistHours": 95.0,
                "allStylesHours": 44.0,
                "cached": False,
            }

        with patch.object(self.plugin, "_query_hltb_sync", side_effect=fake_hltb):
            first = await self.plugin.get_hltb_time(1145360, "Hades")
            self.assertEqual(first["status"], "ok")
            self.assertFalse(first["cached"])
            self.assertEqual(calls, 1)

            second = await self.plugin.get_hltb_time(1145360, "Hades")
            self.assertTrue(second["cached"])
            self.assertEqual(second["mainHours"], 22.5)
            self.assertEqual(calls, 1)

        await self.plugin.clear_cache()
        stats = await self.plugin.get_cache_stats()
        self.assertEqual(stats["entries"], 0)

    async def test_saved_times_survive_empty_or_unusable_results(self) -> None:
        found = {"data": [{"game_name": "Sample", "comp_main": 36000}]}
        with (
            patch.object(self.plugin, "_discover_hltb_config_sync", return_value=("https://example.invalid", None)),
            patch.object(self.plugin, "_post_json_sync", side_effect=[found, {"data": []}, {}, None]) as post,
        ):
            self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["mainHours"], 10.0)
            for _ in range(3):
                self.plugin._db_conn.execute("UPDATE hltb_cache SET fetched_at = 0")
                self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["mainHours"], 10.0)
            self.assertEqual(post.call_count, 4)
        self.assertEqual((await self.plugin.get_hltb_time(60, "Sample", True))["mainHours"], 10.0)

    async def test_repeated_hltb_failures_restart_the_one_minute_cooldown(self) -> None:
        with patch.object(self.plugin, "_query_hltb_sync", side_effect=OSError("offline")) as query:
            self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["status"], "error")
            await self.plugin.connection_restored()
            for _ in range(2):
                self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["status"], "error")
            self.assertEqual(query.call_count, 2)
            self.plugin._db_conn.execute("UPDATE hltb_cache SET fetched_at = fetched_at - 61")
            for _ in range(2):
                self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["status"], "error")
            self.assertEqual(query.call_count, 3)

    async def test_missed_search_keeps_saved_times_without_searching_each_time(self) -> None:
        found = main.parse_hltb_entry({"game_name": "Sample", "comp_main": 36000})
        with patch.object(self.plugin, "_query_hltb_sync", side_effect=[found, main.parse_hltb_entry(None)]) as query:
            self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["mainHours"], 10.0)
            self.plugin._db_conn.execute("UPDATE hltb_cache SET fetched_at = 0")
            for _ in range(3):
                self.assertEqual((await self.plugin.get_hltb_time(60, "Sample"))["mainHours"], 10.0)
            self.assertEqual(query.call_count, 2)

    async def test_lookups_waiting_for_a_slot(self) -> None:
        found = main.parse_hltb_entry({"game_name": "Sample", "comp_main": 3600})
        with patch.object(self.plugin, "_query_hltb_sync", return_value=found):
            for action, status in ((self.plugin.connection_restored, "ok"), (self.plugin.clear_cache, "error")):
                with self.subTest(action.__name__):
                    async with self.plugin._hltb_slots, self.plugin._hltb_slots:
                        task = asyncio.create_task(self.plugin.get_hltb_time(61, "Sample"))
                        await asyncio.sleep(0)
                        await asyncio.sleep(0)
                        self.assertTrue(self.plugin._hltb_inflight)
                        await action()
                    # A reconnect lets the lookup finish. After Clear Cache the frontend gets an answer
                    # it does not keep, never a "not_found" that would hide the time all session.
                    self.assertEqual((await task)["status"], status)
                    await self.plugin.clear_cache()

    async def test_queued_hltb_lookups_respect_opt_out(self) -> None:
        await self.plugin.save_settings({"hltbNonSteam": True})
        with patch.object(self.plugin, "_query_hltb_sync", return_value=main.parse_hltb_entry(None)) as query:
            for app_id, setting in ((3012345678, {"hltbNonSteam": False}), (620, {"hltbDisplay": "off"})):
                with self.subTest(setting):
                    async with self.plugin._hltb_slots, self.plugin._hltb_slots:
                        task = asyncio.create_task(self.plugin.get_hltb_time(app_id, "Sample"))
                        await asyncio.sleep(0)  # Let get_hltb_time create the shared request.
                        await asyncio.sleep(0)  # Let the shared request reach the busy slots.
                        self.assertTrue(self.plugin._hltb_inflight)
                        await self.plugin.save_settings(setting)
                    self.assertEqual((await task)["status"], "disabled")
                    query.assert_not_called()
        self.assertEqual((await self.plugin.get_cache_stats())["entries"], 0)

    async def test_hltb_opt_out_applies_before_the_disk_write_finishes(self) -> None:
        for app_id, change in ((3012345678, {"hltbNonSteam": False}), (620, {"hltbDisplay": "off"})):
            with self.subTest(app_id=app_id):
                await self.plugin.save_settings({"hltbNonSteam": True, "hltbDisplay": "main"})
                # Simulate a search worker reaching its final permission check during the write.
                with (
                    patch.object(self.plugin, "_discover_hltb_config_sync", return_value=("https://example.invalid", None)),
                    patch.object(self.plugin, "_post_json_sync", return_value={"data": []}) as post,
                    patch.object(main, "write_json_atomic",
                                 side_effect=lambda *_: self.plugin._query_hltb_sync(app_id, "Sample")),
                ):
                    await self.plugin.save_settings(change)
                    post.assert_not_called()

    async def test_opt_out_during_hltb_setup_prevents_sending_the_title(self) -> None:
        # Ordinary shortcuts keep their high IDs. Mods with Steam-range IDs use title-only searches.
        for app_id in (3012345678, 0):
            with self.subTest(app_id=app_id):
                await self._check_opt_out_during_hltb_setup(app_id)

    async def _check_opt_out_during_hltb_setup(self, app_id: int) -> None:
        started, release = threading.Event(), threading.Event()

        def discover():
            started.set()
            release.wait(5)
            return "https://example.invalid", None

        await self.plugin.save_settings({"hltbNonSteam": True})
        with (
            patch.object(self.plugin, "_discover_hltb_config_sync", side_effect=discover),
            patch.object(self.plugin, "_post_json_sync", return_value={"data": []}) as post,
        ):
            task = asyncio.create_task(self.plugin.get_hltb_time(app_id, "My Shortcut"))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                await self.plugin.save_settings({"hltbNonSteam": False})
            finally:
                release.set()
            self.assertEqual((await task)["status"], "disabled")
            post.assert_not_called()
        self.assertEqual((await self.plugin.get_cache_stats())["entries"], 0)

    async def test_non_steam_names_are_sent_only_when_allowed(self) -> None:
        shortcut = 3012345678
        self.assertFalse((await self.plugin.get_settings())["hltbNonSteam"])
        result = main.parse_hltb_entry({"game_name": "Sample", "comp_main": 3600})
        with patch.object(self.plugin, "_query_hltb_sync", return_value=result) as query:
            for app_id in (shortcut, 0, -1):
                self.assertEqual((await self.plugin.get_hltb_time(app_id, "My Shortcut"))["status"], "disabled")
            self.assertEqual((await self.plugin.get_hltb_time(shortcut, "My Shortcut", True))["status"], "disabled")
            query.assert_not_called()
            self.assertTrue((await self.plugin.save_settings({"hltbNonSteam": 1}))["hltbNonSteam"])
            self.assertEqual((await self.plugin.get_hltb_time(shortcut, "My Shortcut"))["status"], "ok")
            query.assert_called_once()
            # "Off" applies even to a request sent before the frontend loaded the settings.
            await self.plugin.save_settings({"hltbDisplay": "off"})
            self.assertEqual((await self.plugin.get_hltb_time(620, "Portal 2"))["status"], "disabled")
            query.assert_called_once()

        await self.plugin.save_settings({"hltbDisplay": "main"})
        with (
            patch.object(self.plugin, "_query_hltb_sync", side_effect=OSError("offline")),
            self.assertLogs("decky_test", level="INFO") as logs,
        ):
            await self.plugin.get_hltb_time(shortcut, "Private Shortcut Name")
            await self.plugin.get_hltb_time(0, "Private Shortcut Name")
            await self.plugin.get_hltb_time(0, "Another Private Name")
        self.assertIn(f"app {shortcut}", logs.output[-3])
        # Title-only lookups are told apart by a hash, never by the name or a shared "app 0".
        title_logs = logs.output[-2:]
        self.assertTrue(all("title lookup " in line for line in title_logs))
        self.assertNotEqual(*(line.split("title lookup ")[1][:8] for line in title_logs))
        self.assertNotIn("Private", "\n".join(logs.output))

    async def test_cache_stats_installed_readiness_and_offline_preload_state(self) -> None:
        # App 10: usable saved details + header; App 20: saved details kept across refresh failure;
        # App 30: cached error only; App 40: HLTB only; App 50: installed but unsaved.
        self.plugin._write_cache(10, {"appId": 10, "status": "ok", "title": "Alpha"}, False)
        self.plugin._write_cache(20, {"appId": 20, "status": "ok", "title": "Beta"}, True)
        self.plugin._write_cache(30, {"appId": 30, "status": "error", "title": None}, True)
        self.plugin._write_hltb_cache("40:delta", {"status": "ok", "mainHours": 5}, False)
        self.plugin._db_conn.execute(
            "INSERT OR REPLACE INTO headers VALUES (?, ?, ?, ?, ?)",
            (10, "https://shared.fastly.steamstatic.com/10.jpg", "image/jpeg", b"img", main.time.time()),
        )
        self.plugin._db_conn.commit()

        stats = await self.plugin.get_cache_stats([10, 20, 30, 50, 10, -5, 2500000000])
        self.assertEqual(stats["savedGames"], 2)
        self.assertEqual(stats["installedTotal"], 4)
        self.assertEqual(stats["installedSaved"], 2)
        self.assertEqual(stats["installedHeaders"], 1)

        with patch.object(self.plugin, "_fetch_json_sync", side_effect=OSError("offline")):
            self.assertTrue(await self.plugin.start_preload([50]))
            await self.plugin._preload_task
        self.assertEqual(self.plugin._preload["state"], "offline")


if __name__ == "__main__":
    unittest.main()
