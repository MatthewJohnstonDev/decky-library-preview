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

    async def test_settings_persistence_and_clamping(self) -> None:
        defaults = await self.plugin.get_settings()
        self.assertTrue(defaults["enabled"])
        self.assertEqual(defaults["settingsVersion"], 4)
        self.assertEqual(defaults["triggerMode"], "manual")
        self.assertEqual(defaults["toggleShortcut"], "r3")
        self.assertEqual(defaults["mediaCycleShortcut"], "l3")
        self.assertTrue(defaults["showTriggerPrompt"])
        self.assertFalse(defaults["waitForTrailerReady"])
        self.assertFalse(defaults["showGenres"])
        self.assertTrue(defaults["showLibraryStatus"])
        self.assertTrue(defaults["showControlHints"])
        self.assertTrue(defaults["showOnWishlist"])
        self.assertEqual(defaults["cardPosition"], "split_right")
        self.assertEqual(defaults["splitWidth"], 380)
        self.assertEqual(defaults["dockWidth"], 840)
        self.assertEqual(defaults["descriptionLines"], 5)
        self.assertEqual(defaults["hoverDelayMs"], 1200)

        saved = await self.plugin.save_settings(
            {
                "triggerMode": "hybrid",
                "toggleShortcut": "l3",
                "mediaCycleShortcut": "r3",
                "showTriggerPrompt": False,
                "hoverDelayMs": 99999,
                "splitWidth": 900,
                "dockWidth": 1500,
                "cardWidth": 100,
                "cardHeightMode": "manual",
                "cardHeight": 600,
                "cardPosition": "beside_card",
                "descriptionLines": 12,
                "dimBackground": True,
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
                "waitForTrailerReady": True,
                "maxResolution": 720,
            }
        )
        self.assertEqual(saved["triggerMode"], "hybrid")
        self.assertEqual(saved["toggleShortcut"], "l3")
        self.assertEqual(saved["mediaCycleShortcut"], "r3")
        self.assertFalse(saved["showTriggerPrompt"])
        self.assertTrue(saved["waitForTrailerReady"])
        self.assertEqual(saved["muteShortcut"], "l3")
        self.assertFalse(saved["screenshotSlideshow"])
        self.assertFalse(saved["showAchievements"])
        self.assertFalse(saved["showMetacritic"])
        self.assertFalse(saved["showCompatibilityBadges"])
        self.assertFalse(saved["showLibraryStatus"])
        self.assertFalse(saved["showControlHints"])
        self.assertFalse(saved["showOnWishlist"])
        self.assertEqual(saved["hoverDelayMs"], 5000)
        self.assertEqual(saved["splitWidth"], 560)
        self.assertEqual(saved["dockWidth"], 1160)
        self.assertEqual(saved["cardWidth"], 280)
        self.assertEqual(saved["cardHeightMode"], "manual")
        self.assertEqual(saved["cardHeight"], 600)
        self.assertEqual(saved["cardPosition"], "beside_card")
        self.assertEqual(saved["descriptionLines"], 8)
        self.assertTrue(saved["dimBackground"])
        self.assertTrue(saved["showGenres"])
        self.assertFalse(saved["autoPlayTrailer"])
        self.assertEqual(saved["maxResolution"], 720)

        wide = await self.plugin.save_settings({
            "triggerMode": "invalid",
            "toggleShortcut": "invalid",
            "mediaCycleShortcut": "invalid",
            "splitWidth": 100,
            "dockWidth": 100,
            "cardWidth": 880,
            "cardHeightMode": "invalid",
            "cardHeight": 50,
            "cardPosition": "invalid",
        })
        self.assertEqual(wide["triggerMode"], "manual")
        self.assertEqual(wide["toggleShortcut"], "r3")
        self.assertEqual(wide["mediaCycleShortcut"], "l3")
        self.assertEqual(wide["splitWidth"], 280)
        self.assertEqual(wide["dockWidth"], 560)
        self.assertEqual(wide["cardWidth"], 880)
        self.assertEqual(wide["cardHeightMode"], "auto")
        self.assertEqual(wide["cardHeight"], 240)
        self.assertEqual(wide["cardPosition"], "split_right")

        # Reload into a fresh Plugin instance to verify disk persistence
        reloaded_plugin = main.Plugin()
        await reloaded_plugin._main()
        try:
            reloaded = await reloaded_plugin.get_settings()
            self.assertEqual(reloaded["hoverDelayMs"], 5000)
            self.assertEqual(reloaded["maxResolution"], 720)
            self.assertEqual(reloaded["cardWidth"], 880)
            self.assertEqual(reloaded["splitWidth"], 280)
            self.assertEqual(reloaded["dockWidth"], 560)
            self.assertTrue(reloaded["dimBackground"])
            self.assertTrue(reloaded["showGenres"])
        finally:
            await reloaded_plugin._unload()

    async def test_legacy_v1_settings_migrate_once_to_split_right(self) -> None:
        # Write a legacy v1.1.6 settings.json (no settingsVersion)
        self.plugin.settings_file.write_text(
            '{"enabled": true, "cardPosition": "over_card", "waitForTrailerReady": true, "hoverDelayMs": 1500, "descriptionLines": 3}',
            encoding="utf-8",
        )
        migrated_plugin = main.Plugin()
        await migrated_plugin._main()
        try:
            s = await migrated_plugin.get_settings()
            self.assertEqual(s["settingsVersion"], 4)
            self.assertEqual(s["cardPosition"], "split_right")
            self.assertEqual(s["splitWidth"], 380)
            self.assertEqual(s["triggerMode"], "manual")
            self.assertFalse(s["waitForTrailerReady"])
            self.assertEqual(s["hoverDelayMs"], 1200)
            self.assertEqual(s["descriptionLines"], 5)

            # Once on v4, explicitly choosing over_card again is preserved across restarts
            await migrated_plugin.save_settings({"cardPosition": "over_card"})
        finally:
            await migrated_plugin._unload()

        second_plugin = main.Plugin()
        await second_plugin._main()
        try:
            s2 = await second_plugin.get_settings()
            self.assertEqual(s2["settingsVersion"], 4)
            self.assertEqual(s2["cardPosition"], "over_card")
        finally:
            await second_plugin._unload()

    async def test_v3_split_width_migrates_default_460_to_380_but_keeps_custom(self) -> None:
        self.plugin.settings_file.write_text(
            '{"settingsVersion": 3, "cardPosition": "split_right", "splitWidth": 460}',
            encoding="utf-8",
        )
        p1 = main.Plugin()
        await p1._main()
        try:
            s1 = await p1.get_settings()
            self.assertEqual(s1["settingsVersion"], 4)
            self.assertEqual(s1["splitWidth"], 380)
        finally:
            await p1._unload()

        # Custom user splitWidth (e.g. 520) should NOT be overwritten
        self.plugin.settings_file.write_text(
            '{"settingsVersion": 3, "cardPosition": "split_right", "splitWidth": 520}',
            encoding="utf-8",
        )
        p2 = main.Plugin()
        await p2._main()
        try:
            s2 = await p2.get_settings()
            self.assertEqual(s2["settingsVersion"], 4)
            self.assertEqual(s2["splitWidth"], 520)
        finally:
            await p2._unload()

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
