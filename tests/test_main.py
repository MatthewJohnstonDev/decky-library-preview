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
        self.assertEqual(parsed["releaseYear"], "2022")
        self.assertEqual(parsed["releaseDate"], "Feb 24, 2022")
        self.assertEqual(parsed["publishers"], ["Bandai Namco"])
        self.assertEqual(parsed["controllerSupport"], "full")
        self.assertEqual(parsed["categories"], [28, 1])
        self.assertEqual(parsed["dlcCount"], 2)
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
        await self.plugin.save_settings({"autoWidth": True, "showFeatures": False,
                                         "showPublisher": False, "showRecentReviews": False})
        saved = self.plugin._load_settings_from_disk()
        self.assertTrue(saved["autoWidth"])
        self.assertEqual(saved["splitWidth"], 520)
        for key in ("showPublisher", "showRecentReviews", "showFeatures"):
            self.assertFalse(saved[key])

    async def test_preload_caches_recent_reviews_and_deck_notes_independently(self):
        note = "#SteamDeckVerified_TestResult_InterfaceTextIsNotLegible"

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
            if "ajaxgetdeckappcompatibilityreport?nAppID=42" in url:
                return {"success": 1, "results": {
                    "appid": 42, "resolved_category": 2, "resolved_items": [
                        {"display_type": 4, "loc_token": note},
                        {"display_type": 3, "loc_token": note},
                        {"display_type": 1, "loc_token": "#NotADeckToken"},
                    ],
                }}
            if "protondb" in url:
                return {"tier": "platinum"}
            raise AssertionError(url)

        self.plugin.settings["hltbDisplay"] = "off"
        with (patch.object(self.plugin, "_fetch_json_sync", side_effect=fetch) as http,
              patch.object(self.plugin, "_fetch_header_sync", return_value=("image/jpeg", b"art"))):
            for _ in range(2):
                self.assertTrue(await self.plugin.start_preload([42]))
                await self.plugin._preload_task
            self.assertEqual(http.call_count, 5)
            self.assertEqual((await self.plugin.get_preview_extra(42, "recent"))["recentReviewTotal"], 3)
            self.assertEqual((await self.plugin.get_preview_extra(42, "deck"))["deckNotes"], [{"type": 3, "token": note}])
            self.plugin._db_conn.execute("UPDATE game_previews SET fetched_at = 0")
            cached = await self.plugin.get_preview_details(42, cache_only=True)
            self.assertTrue(cached["stale"])
            self.assertEqual(cached["recentReviewPercent"], 66)
            self.assertEqual(cached["deckNotes"], [{"type": 3, "token": note}])
            self.assertEqual(cached["protondbTier"], "platinum")
            self.assertEqual(http.call_count, 5)

    async def test_disabled_or_unavailable_extras_do_not_poison_the_preview(self):
        self.plugin._write_cache(42, {"appId": 42, "status": "ok", "title": "Saved"}, False)
        self.plugin.settings.update(showRecentReviews=False, showCompatibilityBadges=False)
        with patch.object(self.plugin, "_fetch_json_sync", side_effect=main.RateLimitError()) as fetch:
            for kind in ("recent", "deck"):
                self.assertEqual(await self.plugin.get_preview_extra(42, kind), {})
            fetch.assert_not_called()
            self.plugin.settings.update(showRecentReviews=True, showCompatibilityBadges=True)
            for _ in range(2):
                self.assertEqual(await self.plugin.get_preview_extra(42, "recent"), {})
            fetch.assert_called_once()
        with patch.object(self.plugin, "_fetch_json_sync", return_value={"success": 0}) as fetch:
            self.assertEqual(await self.plugin.get_preview_extra(42, "deck"), {})
            fetch.assert_called_once()
        data = await self.plugin.get_preview_details(42, cache_only=True)
        self.assertNotIn("recentReady", data)
        self.assertNotIn("deckReady", data)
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
        self.assertTrue(defaults["showLibraryStatus"])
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
        self.assertFalse(saved["showAchievements"])
        self.assertFalse(saved["showMetacritic"])
        self.assertFalse(saved["showCompatibilityBadges"])
        self.assertFalse(saved["showLibraryStatus"])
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


if __name__ == "__main__":
    unittest.main()
