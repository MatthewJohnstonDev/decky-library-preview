from __future__ import annotations

import asyncio
import base64
import contextlib
import difflib
import hashlib
import html
import json
import os
import re
import sqlite3
import ssl
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

import decky

VALID_CACHE_TTL_SECONDS = 7 * 24 * 3600  # 7 days
HLTB_CACHE_TTL_SECONDS = 14 * 24 * 3600  # 14 days
ERROR_CACHE_TTL_SECONDS = 6 * 3600       # 6 hours
TRANSIENT_ERROR_SECONDS = 60
MAX_HEADER_BYTES = 1024 * 1024
RATE_LIMIT_COOLDOWN_SECONDS = 120        # 2 minutes
HLTB_CONFIG_TTL_SECONDS = 3600           # 1 hour
HLTB_TOKEN_TTL_SECONDS = 600             # 10 minutes
REQUEST_TIMEOUT_SECONDS = 8
SQLITE_DAMAGE_CODES = (11, 26)           # SQLITE_CORRUPT, SQLITE_NOTADB
CACHE_SCHEMA_VERSION = 5
HLTB_CACHE_SCHEMA_VERSION = 2

HLTB_MODES = ("off", "main", "main_extra", "completionist", "all")
TOGGLE_SHORTCUT_MODES = ("r3", "l3", "y")
SHORTCUT_MODES = ("y", "l3", "r3", "none")
MUTE_SHORTCUTS = SHORTCUT_MODES

SETTINGS_SCHEMA_VERSION = 5

DEFAULT_SETTINGS: Dict[str, Any] = {
    "settingsVersion": SETTINGS_SCHEMA_VERSION,
    "enabled": True,
    "toggleShortcut": "r3",
    "mediaCycleShortcut": "l3",
    "showTriggerPrompt": True,
    "autoPlayTrailer": True,  # Compatibility with existing settings
    "playbackMode": "automatic",
    "descriptionSpeed": 18,
    "reduceMotion": False,
    "cacheLimitMB": 128,
    "muteTrailer": True,
    "muteShortcut": "y",
    "screenshotSlideshow": True,
    "trailerVolume": 0.35,
    "showOnHome": True,
    "showOnLibrary": True,
    "splitWidth": 380,
    "autoWidth": True,
    "autoWidthPercent": 30,
    "autoWidthMax": 760,
    "showDescription": True,
    "showGenres": False,
    "showMetacritic": True,
    "showCompatibilityBadges": True,
    "showRecentReviews": False,
    "showControlHints": True,
    "maxResolution": 480,
    "hltbDisplay": "main",
    # A shortcut's name is whatever the user typed, so it is sent to HowLongToBeat only when allowed.
    "hltbNonSteam": False,
}

BLOCK_TAG_RE = re.compile(r"<(?:br\s*/?|/?(?:p|div|li|ul|ol|h[1-6]|tr)[^>]*)>", re.IGNORECASE)
TAG_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")
TRADEMARK_RE = re.compile(r"[®™©]")
NON_ALNUM_RE = re.compile(r"[^\w\s]", re.UNICODE)
NEXT_SCRIPT_RE = re.compile(r'src=["\']([^"\']*\/_next\/static\/chunks\/[^"\']+\.js)["\']')
HLTB_API_RE = re.compile(
    r"""fetch\s*\(\s*["'](/api/[a-zA-Z0-9_/-]+)["']\s*,\s*\{\s*method\s*:\s*["']POST["']"""
)
HLTB_INIT_RE = re.compile(
    r"""[`"'](/api/[a-zA-Z0-9_/-]+/init)(?:\?[^`"']*)?[`"']"""
)

HLTB_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def normalize_game_title(name: Optional[str]) -> str:
    """Normalize a game title for HowLongToBeat search and fuzzy matching."""
    if not name:
        return ""
    cleaned = TRADEMARK_RE.sub("", name)
    cleaned = NON_ALNUM_RE.sub(" ", cleaned)
    return WHITESPACE_RE.sub(" ", cleaned).strip().lower()


def select_best_hltb_match(
    results: Any, app_id: int, target_title: str
) -> Optional[Dict[str, Any]]:
    """Choose the best HLTB result by Steam AppID match first, then title similarity."""
    if not isinstance(results, list) or not results:
        return None

    if app_id > 0 and app_id < 2147483648:
        for item in results:
            if isinstance(item, dict) and item.get("profile_steam") == app_id:
                return item

    norm_target = normalize_game_title(target_title)
    if not norm_target:
        first = results[0]
        return first if isinstance(first, dict) else None

    best_item: Optional[Dict[str, Any]] = None
    best_score = 0.0
    for item in results:
        if not isinstance(item, dict):
            continue
        candidate_name = normalize_game_title(str(item.get("game_name") or ""))
        if not candidate_name:
            continue
        if candidate_name == norm_target:
            return item
        ratio = difflib.SequenceMatcher(None, norm_target, candidate_name).ratio()
        if ratio > best_score:
            best_score = ratio
            best_item = item

    if best_item is not None and best_score >= 0.62:
        return best_item
    return None


def _seconds_to_hours(seconds: Any) -> Optional[float]:
    try:
        secs = float(seconds or 0)
    except (TypeError, ValueError):
        return None
    if secs <= 0:
        return None
    return round(secs / 3600.0, 2)


def parse_hltb_entry(entry: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Convert an HLTB search result dict into normalized hour figures."""
    if not isinstance(entry, dict):
        return {
            "status": "not_found",
            "gameName": None,
            "mainHours": None,
            "mainExtraHours": None,
            "completionistHours": None,
            "allStylesHours": None,
            "cached": False,
        }

    main_h = _seconds_to_hours(entry.get("comp_main"))
    extra_h = _seconds_to_hours(entry.get("comp_plus"))
    comp_h = _seconds_to_hours(entry.get("comp_100"))
    all_h = _seconds_to_hours(entry.get("comp_all"))

    if not any((main_h, extra_h, comp_h, all_h)):
        return {
            "status": "not_found",
            "gameName": str(entry.get("game_name") or "") or None,
            "mainHours": None,
            "mainExtraHours": None,
            "completionistHours": None,
            "allStylesHours": None,
            "cached": False,
        }

    return {
        "status": "ok",
        "gameName": str(entry.get("game_name") or "") or None,
        "mainHours": main_h,
        "mainExtraHours": extra_h,
        "completionistHours": comp_h,
        "allStylesHours": all_h,
        "cached": False,
    }


def disabled_hltb_result() -> Dict[str, Any]:
    return {**parse_hltb_entry(None), "status": "disabled"}


def clean_html_text(raw: Optional[str]) -> str:
    """Decode HTML entities, strip tags, and normalize whitespace."""
    if not raw:
        return ""
    unescaped = html.unescape(raw)
    with_breaks = BLOCK_TAG_RE.sub(" ", unescaped)
    stripped = TAG_RE.sub("", with_breaks)
    return WHITESPACE_RE.sub(" ", stripped).strip()


def extract_trailers(movies: Any, limit: int = 4) -> List[Dict[str, Optional[str]]]:
    """Extract up to `limit` playable trailers (preferring highlight=True first)."""
    if not isinstance(movies, list) or not movies:
        return []

    sorted_movies = sorted(
        (m for m in movies if isinstance(m, dict)),
        key=lambda m: 0 if m.get("highlight") else 1,
    )

    trailers: List[Dict[str, Optional[str]]] = []
    for movie in sorted_movies:
        mp4 = movie.get("mp4") if isinstance(movie.get("mp4"), dict) else {}
        webm = movie.get("webm") if isinstance(movie.get("webm"), dict) else {}

        hls_url = movie.get("hls_h264") or None
        dash_url = movie.get("dash_h264") or None
        dash_av1_url = movie.get("dash_av1") or None
        mp4_url = mp4.get("480") or mp4.get("max") or None
        webm_url = webm.get("480") or webm.get("max") or None

        if any((hls_url, dash_av1_url, mp4_url, webm_url)):
            trailers.append(
                {
                    "name": str(movie.get("name") or ""),
                    "thumbnail": movie.get("thumbnail") or None,
                    "hlsUrl": hls_url,
                    "dashUrl": dash_url,
                    "dashAv1Url": dash_av1_url,
                    "mp4Url": mp4_url,
                    "webmUrl": webm_url,
                }
            )
            if len(trailers) >= limit:
                break
    return trailers


def extract_best_trailer(movies: Any) -> Optional[Dict[str, Optional[str]]]:
    """Select the primary trailer (preferring highlight=True) and normalize URLs."""
    trailers = extract_trailers(movies, limit=1)
    return trailers[0] if trailers else None


PROTONDB_TIERS = ("platinum", "gold", "silver", "bronze", "borked", "native")


def parse_protondb_tier(payload: Any) -> Optional[str]:
    """Normalize a ProtonDB summary API response into a known tier slug."""
    if not isinstance(payload, dict):
        return None
    tier = str(payload.get("tier") or "").strip().lower()
    return tier if tier in PROTONDB_TIERS else None


class InvalidResponseError(ValueError):
    """A service answered without usable data, for example with an empty object."""


def check_appdetails(app_id: int, payload: Any) -> None:
    """Reject a reply that can't be Steam's answer for this app, so it never replaces saved details.

    Steam answers {"<id>": {"success": false}} for an app it doesn't list. A reply without that
    entry, such as {} or null, or a listed app without a name, counts as a failed request.
    """
    entry = payload.get(str(app_id)) if isinstance(payload, dict) else None
    if not isinstance(entry, dict) or "success" not in entry:
        raise InvalidResponseError("Steam returned no entry for the app")
    data = entry.get("data")
    if entry["success"] and not (isinstance(data, dict) and str(data.get("name") or "").strip()):
        raise InvalidResponseError("Steam returned incomplete details")


def _as_int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def find_store_item(app_id: int, payload: Any) -> Optional[Dict[str, Any]]:
    """Return this app's successful entry from an IStoreBrowseService reply."""
    response = payload.get("response") if isinstance(payload, dict) else None
    items = response.get("store_items") if isinstance(response, dict) else None
    for item in items if isinstance(items, list) else []:
        # Failed items can still echo the requested ID. Some replies omit the result code.
        if not isinstance(item, dict) or item.get("success", 1) != 1:
            continue
        if app_id in (_as_int(item.get("appid")), _as_int(item.get("id"))):
            return item
    return None


def has_store_ratings(app_id: int, payload: Any) -> bool:
    """True when a reviews reply describes this app, even one with no reviews yet."""
    if find_store_item(app_id, payload) is not None:
        return True
    # The older appreviews format carries no app ID.
    return (isinstance(payload, dict) and payload.get("success") == 1
            and isinstance(payload.get("query_summary"), dict))


def parse_steam_responses(
    app_id: int,
    details_payload: Optional[Dict[str, Any]],
    reviews_payload: Optional[Dict[str, Any]],
    protondb_payload: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Combine Steam store appdetails, reviews, and ProtonDB payloads into a normalized preview dict."""
    protondb_tier = parse_protondb_tier(protondb_payload)
    app_entry = (
        details_payload.get(str(app_id))
        if isinstance(details_payload, dict)
        else None
    )

    if not isinstance(app_entry, dict) or not app_entry.get("success"):
        return {
            "appId": app_id,
            "status": "not_found",
            "title": None,
            "shortDescription": "",
            "headerImage": None,
            "genres": [],
            "metacriticScore": None,
            "reviewScoreDesc": None,
            "reviewPercent": None,
            "totalReviews": 0,
            "deckCategory": 0,
            "protondbTier": protondb_tier,
            "trailer": None,
            "trailers": [],
            "screenshots": [],
            "cached": False,
        }

    data = app_entry.get("data") or {}
    genres = [
        str(g.get("description"))
        for g in (data.get("genres") or [])
        if isinstance(g, dict) and g.get("description")
    ][:4]

    metacritic_obj = data.get("metacritic")
    metacritic_score = (
        metacritic_obj.get("score")
        if isinstance(metacritic_obj, dict) and isinstance(metacritic_obj.get("score"), int)
        else None
    )

    screenshots: List[str] = []
    for shot in (data.get("screenshots") or [])[:6]:
        if isinstance(shot, dict):
            url = shot.get("path_thumbnail") or shot.get("path_full")
            if url:
                screenshots.append(str(url))

    ratings = parse_store_ratings(app_id, reviews_payload, data.get("recommendations"))
    trailers = extract_trailers(data.get("movies"), limit=4)

    return {
        "appId": app_id,
        "status": "ok",
        "title": str(data.get("name") or ""),
        "shortDescription": clean_html_text(data.get("short_description")),
        "headerImage": data.get("header_image")
        or f"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{app_id}/header.jpg",
        "genres": genres,
        "metacriticScore": metacritic_score,
        **ratings,
        "protondbTier": protondb_tier,
        "trailer": trailers[0] if trailers else None,
        "trailers": trailers,
        "screenshots": screenshots,
        "cached": False,
    }


def parse_store_ratings(
    app_id: int, reviews_payload: Optional[Dict[str, Any]], recs: Any = None
) -> Dict[str, Any]:
    review_score_desc: Optional[str] = None
    review_percent: Optional[int] = None
    total_reviews = 0
    deck_category = 0

    if isinstance(reviews_payload, dict) and isinstance(reviews_payload.get("response"), dict):
        matched_item = find_store_item(app_id, reviews_payload)
        if isinstance(matched_item, dict):
            platforms_obj = matched_item.get("platforms")
            if isinstance(platforms_obj, dict):
                try:
                    deck_category = int(platforms_obj.get("steam_deck_compat_category") or 0)
                except (TypeError, ValueError):
                    deck_category = 0
        if isinstance(matched_item, dict) and isinstance(matched_item.get("reviews"), dict):
            reviews_obj = matched_item["reviews"]
            summary: Dict[str, Any] = {}
            for key in ("summary_filtered", "summary_language_specific", "summary_unfiltered"):
                cand = reviews_obj.get(key)
                if isinstance(cand, dict):
                    cand_count = int(cand.get("review_count") or 0)
                    if cand_count > 0 or not summary:
                        summary = cand
                    if cand_count > 0:
                        break
            total_reviews = max(0, int(summary.get("review_count") or 0))
            if total_reviews > 0:
                pct = summary.get("percent_positive")
                if pct is not None:
                    review_percent = int(pct)
                desc = str(summary.get("review_score_label") or "").strip()
                if desc and desc.lower() != "no user reviews":
                    review_score_desc = desc
    elif isinstance(reviews_payload, dict) and reviews_payload.get("success") == 1:
        qs = reviews_payload.get("query_summary") or {}
        if isinstance(qs, dict):
            pos = int(qs.get("total_positive") or 0)
            neg = int(qs.get("total_negative") or 0)
            total_reviews = int(qs.get("total_reviews") or (pos + neg))
            desc = str(qs.get("review_score_desc") or "").strip()
            if desc and desc.lower() != "no user reviews":
                review_score_desc = desc
            if total_reviews > 0:
                review_percent = round((pos / total_reviews) * 100)

    if total_reviews <= 0:
        if isinstance(recs, dict) and isinstance(recs.get("total"), int):
            total_reviews = max(0, int(recs["total"]))

    return {
        "reviewScoreDesc": review_score_desc,
        "reviewPercent": review_percent,
        "totalReviews": total_reviews,
        "deckCategory": deck_category,
    }


EXTRA_FIELDS = {
    "reviews": ("reviewScoreDesc", "reviewPercent", "totalReviews", "deckCategory"),
    "protondb": ("protondbTier",),
    "recent": ("recentReviewPercent",),
}


def keep_saved_extras(fresh: Dict[str, Any], saved: Dict[str, Any]) -> Dict[str, Any]:
    """Carry optional details over from the previous save until they are looked up again.

    New store details arrive without reviews, ProtonDB or recent reviews. Each one is
    marked as not ready, so it is fetched again, but the saved value stays if that lookup fails.
    """
    merged = dict(fresh)
    for kind, keys in EXTRA_FIELDS.items():
        for key in keys:
            # Appdetails uses zero for an unknown count or category. A 0% rating is valid.
            missing = merged.get(key) is None or (key in ("totalReviews", "deckCategory") and merged[key] == 0)
            if missing and saved.get(key) is not None:
                merged[key] = saved[key]
        # An explicit False also stops _read_cache treating carried-over reviews as current.
        merged[kind + "Ready"] = False
    return merged


def parse_recent_reviews(payload: Dict[str, Any]) -> Dict[str, Any]:
    # Steam supplies a separate daily series for the last 30 days. The longer
    # history contains overlapping monthly totals and must not be counted.
    results = payload.get("results")
    days = results.get("recent") if isinstance(results, dict) else None
    if payload.get("success") != 1 or not isinstance(days, list):
        raise ValueError("Missing recent review history")
    positive = negative = 0
    for day in days:
        up, down = day["recommendations_up"], day["recommendations_down"]
        if type(up) is not int or type(down) is not int or min(up, down) < 0:
            raise ValueError("Invalid review counts")
        positive += up
        negative += down
    total = positive + negative
    return {"recentReviewPercent": positive * 100 // total if total else None}


def write_json_atomic(path: Path, data: Any) -> None:
    """Replace a JSON file in one step, so a failed write leaves the previous file intact."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2)
            fh.flush()
            os.fsync(fh.fileno())
        with contextlib.suppress(OSError):
            # Keep the permissions of the file being replaced. mkstemp creates it as 0600.
            os.chmod(tmp, path.stat().st_mode & 0o777 if path.exists() else 0o644)
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise


def parse_cached_record(raw: Any) -> Optional[Dict[str, Any]]:
    """Read a saved record, or None if it is damaged, so that it is fetched again."""
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _build_ssl_context() -> ssl.SSLContext:
    """Create an SSL context, falling back to certifi if available."""
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def _media_settings(raw: Dict[str, Any], merged: Dict[str, Any]) -> None:
    if "playbackMode" in raw:
        mode = raw["playbackMode"]
        merged["playbackMode"] = mode if mode in ("automatic", "on_demand", "screenshots") else "automatic"
    elif "autoPlayTrailer" in raw:
        merged["playbackMode"] = "automatic" if raw["autoPlayTrailer"] else "screenshots"
    merged["autoPlayTrailer"] = merged["playbackMode"] == "automatic"
    for key, choices in (("descriptionSpeed", (0, 10, 18, 26)), ("cacheLimitMB", (32, 64, 128, 256, 512))):
        if key in raw:
            merged[key] = raw[key] if type(raw[key]) is int and raw[key] in choices else DEFAULT_SETTINGS[key]
    for key, lower, upper in (("autoWidthPercent", 20, 50), ("autoWidthMax", 280, 1920)):
        if key in raw:
            value = raw[key]
            merged[key] = max(lower, min(upper, value)) if type(value) is int else DEFAULT_SETTINGS[key]
    if "reduceMotion" in raw:
        merged["reduceMotion"] = bool(raw["reduceMotion"])


class RateLimitError(Exception):
    """Raised when Steam Store API responds with HTTP 429."""


class Plugin:
    def __init__(self) -> None:
        self.settings_file: Path = Path(".")
        self.db_path: Path = Path(".")
        self.settings: Dict[str, Any] = dict(DEFAULT_SETTINGS)
        # The saved file could be neither read nor moved aside, so it must not be overwritten.
        self._settings_unread: bool = False
        self._db_conn: Optional[sqlite3.Connection] = None
        self._db_lock = threading.Lock()
        self._inflight: Dict[int, asyncio.Task[Dict[str, Any]]] = {}
        self._hltb_inflight: Dict[str, asyncio.Task[Dict[str, Any]]] = {}
        self._extra_inflight: Dict[Tuple[int, str], asyncio.Task[Dict[str, Any]]] = {}
        self._header_inflight: Dict[int, asyncio.Task] = {}
        self._header_slots = asyncio.Semaphore(2)
        self._preload_task: Optional[asyncio.Task] = None
        self._preload = {"state": "idle", "total": 0, "processed": 0, "failed": 0}
        # Counts lookups sent to the network, so a preload only waits after those.
        self._network_lookups: int = 0
        self._hltb_init_lock = threading.Lock()
        self._hltb_slots = asyncio.Semaphore(2)
        self._hltb_config: Optional[Tuple[str, Optional[str], float]] = None
        self._hltb_token: Optional[Tuple[str, Optional[str], Optional[Any], float]] = None
        self._rate_limit_until: float = 0.0
        self._reviews_rate_limit_until: float = 0.0
        self._extra_cooldowns: Dict[str, float] = {}
        self._cache_generation: int = 0
        # Counts reconnections. A failure saved before the latest one is retried at once.
        self._connection_epoch: int = 0
        self._ssl_ctx: Optional[ssl.SSLContext] = None

    async def _main(self) -> None:
        settings_dir = Path(
            getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", None)
            or os.environ.get("DECKY_PLUGIN_SETTINGS_DIR", ".")
        )
        runtime_dir = Path(
            getattr(decky, "DECKY_PLUGIN_RUNTIME_DIR", None)
            or os.environ.get("DECKY_PLUGIN_RUNTIME_DIR", ".")
        )

        settings_dir.mkdir(parents=True, exist_ok=True)
        runtime_dir.mkdir(parents=True, exist_ok=True)

        self.settings_file = settings_dir / "settings.json"
        self.db_path = runtime_dir / "preview_cache.db"
        self._ssl_ctx = _build_ssl_context()

        self.settings = self._load_settings_from_disk()
        self._init_db()
        decky.logger.info("Library Preview plugin backend initialized.")

    async def _unload(self) -> None:
        await self.stop_preload()
        for pending in (self._inflight, self._extra_inflight, self._hltb_inflight, self._header_inflight):
            for task in pending.values():
                task.cancel()
            pending.clear()

        with self._db_lock:
            if self._db_conn is not None:
                try:
                    self._db_conn.close()
                except Exception as exc:
                    decky.logger.warning(f"Error closing preview cache DB: {exc}")
                finally:
                    self._db_conn = None

        decky.logger.info("Library Preview plugin backend unloaded.")

    def _init_db(self) -> None:
        with self._open_cache():
            self._create_db_locked()

    @contextlib.contextmanager
    def _open_cache(self) -> Iterator[None]:
        """Hold the cache lock. `_db_conn` is None inside when there is no usable cache.

        If SQLite finds the file damaged, replace it and carry on after the `with` block, so the
        caller sees a cache miss. Other errors, such as a full disk or a locked file, still raise.
        """
        with self._db_lock:
            try:
                yield
            except sqlite3.DatabaseError as exc:
                # The exception class is not enough: a refused read also raises plain DatabaseError.
                if (getattr(exc, "sqlite_errorcode", 0) & 0xFF) not in SQLITE_DAMAGE_CODES:
                    raise
                self._replace_damaged_db_locked(exc)

    def _damaged_db_path(self) -> Path:
        return self.db_path.with_name(f"{self.db_path.name}.damaged")

    def _close_db_locked(self) -> None:
        if self._db_conn is not None:
            with contextlib.suppress(sqlite3.Error):
                self._db_conn.close()
            self._db_conn = None

    def _delete_journals_locked(self) -> None:
        """SQLite would replay a leftover journal into the next file at the same path."""
        for suffix in ("-journal", "-wal", "-shm"):
            self.db_path.with_name(self.db_path.name + suffix).unlink(missing_ok=True)

    def _replace_damaged_db_locked(self, reason: Exception) -> None:
        decky.logger.error(f"Preview cache is damaged, starting a new one: {reason}")
        self._close_db_locked()
        try:
            # Move the database last. If this is interrupted, the next start finds it and tries again.
            self._delete_journals_locked()
            os.replace(self.db_path, self._damaged_db_path())
            self._create_db_locked()
        except (OSError, sqlite3.Error) as exc:
            # Previews still load from Steam without a cache.
            decky.logger.error(f"Failed to replace the damaged preview cache: {exc}")

    def _create_db_locked(self) -> None:
        try:
            self._db_conn = sqlite3.connect(
                str(self.db_path),
                check_same_thread=False,
                timeout=10.0,
            )
            self._db_conn.execute(
                """
                CREATE TABLE IF NOT EXISTS game_previews (
                    app_id INTEGER PRIMARY KEY,
                    data_json TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    is_error INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            self._db_conn.execute(
                """
                CREATE TABLE IF NOT EXISTS hltb_cache (
                    cache_key TEXT PRIMARY KEY,
                    data_json TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    is_error INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            self._db_conn.execute(
                "CREATE TABLE IF NOT EXISTS headers (app_id INTEGER PRIMARY KEY, "
                "url TEXT NOT NULL, mime TEXT NOT NULL, image BLOB NOT NULL, fetched_at REAL NOT NULL)"
            )
            self._db_conn.execute(
                "CREATE INDEX IF NOT EXISTS game_previews_by_error "
                "ON game_previews(is_error)"
            )
            self._db_conn.commit()
            self._trim_cache_locked()
        except Exception:
            self._close_db_locked()
            raise

    def _trim_cache_locked(self) -> None:
        """Keep the entire SQLite file within budget. Leave headroom after eviction."""
        db = self._db_conn
        if db is None:
            return
        budget = self.settings["cacheLimitMB"] * 1024 * 1024
        page_size = db.execute("PRAGMA page_size").fetchone()[0]
        if db.execute("PRAGMA page_count").fetchone()[0] * page_size <= budget:
            return
        # Drop oldest artwork first, retaining the smaller text records for offline use.
        for table in ("headers", "hltb_cache", "game_previews"):
            while True:
                pages = db.execute("PRAGMA page_count").fetchone()[0]
                free = db.execute("PRAGMA freelist_count").fetchone()[0]
                if (pages - free) * page_size <= budget * 0.9:
                    break
                deleted = db.execute(
                    f"DELETE FROM {table} WHERE rowid IN "
                    f"(SELECT rowid FROM {table} ORDER BY fetched_at LIMIT 32)"
                ).rowcount
                if not deleted:
                    break
        db.commit()
        db.execute("VACUUM")

    def _load_settings_from_disk(self) -> Dict[str, Any]:
        merged = dict(DEFAULT_SETTINGS)
        migrated = False
        self._settings_unread = False
        if self.settings_file.exists():
            try:
                with open(self.settings_file, "r", encoding="utf-8") as fh:
                    raw = json.load(fh)
                if isinstance(raw, dict):
                    raw_version = 1
                    try:
                        raw_version = int(raw.get("settingsVersion") or 1)
                    except (TypeError, ValueError):
                        raw_version = 1
                    for key in DEFAULT_SETTINGS:
                        if key in raw:
                            merged[key] = raw[key]

                    # A saved width predating Auto is an explicit fixed width.
                    if "splitWidth" in raw and "autoWidth" not in raw:
                        merged["autoWidth"] = False
                    _media_settings(raw, merged)
                    if raw_version < SETTINGS_SCHEMA_VERSION:
                        # One-time v3 -> v4 upgrade: slim down default split panel width from 460px to 380px
                        if raw_version < 4 and merged.get("splitWidth") == 460:
                            merged["splitWidth"] = 380
                        # Migrate legacy descriptionLines -> showDescription boolean
                        if "showDescription" not in raw and "descriptionLines" in raw:
                            try:
                                merged["showDescription"] = int(raw["descriptionLines"]) > 0
                            except (TypeError, ValueError):
                                merged["showDescription"] = True
                        # Shortcut is the only activation method, so ensure toggleShortcut is valid
                        if str(merged.get("toggleShortcut")) not in TOGGLE_SHORTCUT_MODES:
                            merged["toggleShortcut"] = "r3"
                        merged["settingsVersion"] = SETTINGS_SCHEMA_VERSION
                        migrated = True
                else:
                    raise ValueError("Settings are not a JSON object")
            except OSError as exc:
                # The file itself may be fine, so leave it and read it again before the next save.
                decky.logger.error(f"Failed to read settings: {exc}")
                self._settings_unread = True
            except Exception as exc:
                decky.logger.error(f"Failed to load settings: {exc}")
                self._keep_damaged_settings()

        if str(merged.get("toggleShortcut")) not in TOGGLE_SHORTCUT_MODES:
            merged["toggleShortcut"] = "r3"
        try:
            merged["splitWidth"] = max(280, min(560, int(merged.get("splitWidth", 380))))
        except (TypeError, ValueError):
            merged["splitWidth"] = 380
        merged["settingsVersion"] = SETTINGS_SCHEMA_VERSION

        if migrated:
            try:
                write_json_atomic(self.settings_file, merged)
            except Exception as exc:
                decky.logger.warning(f"Failed to persist migrated settings: {exc}")
        return merged

    def _keep_damaged_settings(self) -> None:
        """Move unreadable settings aside, so the next save cannot overwrite them."""
        backup = self.settings_file.with_name(f"settings.damaged-{time.time_ns()}.json")
        try:
            os.replace(self.settings_file, backup)
            decky.logger.warning(f"Using default settings. The damaged file was kept as {backup.name}")
        except OSError as exc:
            decky.logger.error(f"Failed to keep the damaged settings: {exc}")
            self._settings_unread = True

    def _sanitize_settings(self, new_settings: Dict[str, Any]) -> Dict[str, Any]:
        merged = dict(self.settings)
        if not isinstance(new_settings, dict):
            return merged

        if "enabled" in new_settings:
            merged["enabled"] = bool(new_settings["enabled"])
        if "toggleShortcut" in new_settings:
            ts = str(new_settings["toggleShortcut"])
            merged["toggleShortcut"] = ts if ts in TOGGLE_SHORTCUT_MODES else "r3"
        if "mediaCycleShortcut" in new_settings:
            mcs = str(new_settings["mediaCycleShortcut"])
            merged["mediaCycleShortcut"] = mcs if mcs in SHORTCUT_MODES else "l3"
        if "showTriggerPrompt" in new_settings:
            merged["showTriggerPrompt"] = bool(new_settings["showTriggerPrompt"])
        _media_settings(new_settings, merged)
        if "muteTrailer" in new_settings:
            merged["muteTrailer"] = bool(new_settings["muteTrailer"])
        if "trailerVolume" in new_settings:
            merged["trailerVolume"] = max(0.0, min(1.0, float(new_settings["trailerVolume"])))
        if "showOnHome" in new_settings:
            merged["showOnHome"] = bool(new_settings["showOnHome"])
        if "showOnLibrary" in new_settings:
            merged["showOnLibrary"] = bool(new_settings["showOnLibrary"])
        for key in ("autoWidth", "showRecentReviews", "hltbNonSteam"):
            if key in new_settings:
                merged[key] = bool(new_settings[key])
        if "splitWidth" in new_settings:
            merged["splitWidth"] = max(280, min(560, int(new_settings["splitWidth"])))
        if "showDescription" in new_settings:
            merged["showDescription"] = bool(new_settings["showDescription"])
        if "showGenres" in new_settings:
            merged["showGenres"] = bool(new_settings["showGenres"])
        if "muteShortcut" in new_settings:
            ms = str(new_settings["muteShortcut"])
            merged["muteShortcut"] = ms if ms in MUTE_SHORTCUTS else "y"
        if "screenshotSlideshow" in new_settings:
            merged["screenshotSlideshow"] = bool(new_settings["screenshotSlideshow"])
        if "showMetacritic" in new_settings:
            merged["showMetacritic"] = bool(new_settings["showMetacritic"])
        if "showCompatibilityBadges" in new_settings:
            merged["showCompatibilityBadges"] = bool(new_settings["showCompatibilityBadges"])
        if "showControlHints" in new_settings:
            merged["showControlHints"] = bool(new_settings["showControlHints"])
        if "maxResolution" in new_settings:
            res = int(new_settings["maxResolution"])
            merged["maxResolution"] = res if res in (360, 480, 720, 1080) else 480
        if "hltbDisplay" in new_settings:
            mode = str(new_settings["hltbDisplay"])
            merged["hltbDisplay"] = mode if mode in HLTB_MODES else "main"

        merged["settingsVersion"] = SETTINGS_SCHEMA_VERSION
        return merged

    async def get_settings(self) -> Dict[str, Any]:
        return dict(self.settings)

    async def save_settings(self, new_settings: Dict[str, Any]) -> Dict[str, Any]:
        """Apply the keys given and return every setting. The frontend sends only what changed."""
        if self._settings_unread:
            saved = self._load_settings_from_disk()
            if not self._settings_unread:
                self.settings = saved
        try:
            sanitized = self._sanitize_settings(new_settings)
        except (TypeError, ValueError, OverflowError) as exc:
            decky.logger.error(f"Invalid settings: {exc}")
            return dict(self.settings)
        # Search workers can finish setup during the write. Revoke access now and grant it only on success.
        if not sanitized["hltbNonSteam"]:
            self.settings["hltbNonSteam"] = False
        if sanitized["hltbDisplay"] == "off":
            self.settings["hltbDisplay"] = "off"
        if self._settings_unread:
            # The frontend keeps the change and tries again.
            return {**self.settings, "saveFailed": True}
        try:
            write_json_atomic(self.settings_file, sanitized)
        except Exception as exc:
            decky.logger.error(f"Failed to save settings: {exc}")
            return {**self.settings, "saveFailed": True}

        old_limit = self.settings["cacheLimitMB"]
        self.settings = sanitized
        if sanitized["cacheLimitMB"] < old_limit:
            try:
                with self._open_cache():
                    self._trim_cache_locked()
            except Exception as exc:
                decky.logger.error(f"Failed to trim cache: {exc}")
        return dict(self.settings)

    def _failure_ttl(self, data: Dict[str, Any]) -> float:
        # A failed request is retried after a minute, or at once after the connection returns.
        return TRANSIENT_ERROR_SECONDS if data.get("connectionEpoch") == self._connection_epoch else 0

    def _forget_inflight(self) -> None:
        # New callers start their own request instead of joining one already running.
        self._inflight.clear()
        self._extra_inflight.clear()
        self._header_inflight.clear()
        self._hltb_inflight.clear()

    def _invalidate_pending_requests(self) -> None:
        # Late replies must not write into a cache that has been cleared.
        self._cache_generation += 1
        self._forget_inflight()

    async def connection_restored(self) -> None:
        """Retry lookups that failed while offline. Steam's rate-limit cooldowns still apply.

        Requests already running are not joined again, but their results are still saved: only
        Clear Cache raises the cache generation. A failure from before the reconnect is dropped.
        """
        self._connection_epoch += 1
        self._forget_inflight()

    def _keep_saved(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Saved data to write back unchanged when a refresh finds nothing better."""
        return {k: v for k, v in data.items() if k not in ("cached", "stale", "offline")}

    def _read_cache(self, app_id: int, *, successes_only: bool = False) -> Tuple[Optional[Dict[str, Any]], bool]:
        """Return (cached_data, is_fresh). Stale entries are returned with is_fresh=False."""
        row = None
        with self._open_cache():
            if self._db_conn is None:
                return None, False
            row = self._db_conn.execute(
                "SELECT CAST(data_json AS BLOB), fetched_at, is_error FROM game_previews WHERE app_id = ?",
                (app_id,),
            ).fetchone()

        if row is None:
            return None, False

        data_json, fetched_at, is_error = row
        if successes_only and is_error:
            return None, False
        data = parse_cached_record(data_json)
        if data is None:
            return None, False

        ttl = ERROR_CACHE_TTL_SECONDS if is_error else VALID_CACHE_TTL_SECONDS
        if data.get("status") == "error":
            ttl = self._failure_ttl(data)
        schema_ok = data.get("schemaVersion") == CACHE_SCHEMA_VERSION
        # Version 5 previews from before progressive loading already contain
        # successful lookups. Keep them without refetching or migrating rows.
        if schema_ok:
            data.setdefault("reviewsReady", bool(data.get("reviewScoreDesc")))
            data.setdefault("protondbReady", bool(data.get("protondbTier")))
        is_fresh = schema_ok and (time.time() - float(fetched_at)) < ttl
        data["cached"] = True
        return data, is_fresh

    def _write_cache(
        self,
        app_id: int,
        data: Dict[str, Any],
        is_error: bool,
        cache_generation: Optional[int] = None,
    ) -> None:
        with self._open_cache():
            if self._db_conn is None:
                return
            if cache_generation is not None and self._cache_generation != cache_generation:
                return
            payload = dict(data)
            payload["cached"] = False
            payload["schemaVersion"] = CACHE_SCHEMA_VERSION
            self._db_conn.execute(
                """
                INSERT INTO game_previews (app_id, data_json, fetched_at, is_error)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(app_id) DO UPDATE SET
                    data_json = excluded.data_json,
                    fetched_at = excluded.fetched_at,
                    is_error = excluded.is_error
                """,
                (app_id, json.dumps(payload), time.time(), 1 if is_error else 0),
            )
            self._db_conn.commit()
            self._trim_cache_locked()

    async def _run_lookup(self, fetch: Any, *args: Any) -> Any:
        """Run a blocking network request in a worker thread."""
        self._network_lookups += 1
        return await asyncio.to_thread(fetch, *args)

    def _fetch_json_sync(self, url: str) -> Dict[str, Any]:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "DeckyLibraryPreview/1.0 (SteamDeck)",
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(
                req,
                timeout=REQUEST_TIMEOUT_SECONDS,
                context=self._ssl_ctx,
            ) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return json.loads(raw)
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                raise RateLimitError("Steam Store rate limit exceeded (HTTP 429)") from exc
            raise

    def _fetch_store_browse_reviews_sync(self, app_id: int) -> Dict[str, Any]:
        input_payload = {
            "ids": [{"appid": int(app_id)}],
            "context": {"language": "english", "country_code": "US"},
            "data_request": {"include_reviews": True, "include_platforms": True},
        }
        encoded = urllib.parse.quote(json.dumps(input_payload, separators=(",", ":")))
        url = f"https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json={encoded}"
        return self._fetch_json_sync(url)

    def _fetch_protondb_sync(self, app_id: int) -> Optional[Dict[str, Any]]:
        url = f"https://www.protondb.com/api/v1/reports/summaries/{int(app_id)}.json"
        return self._fetch_json_sync(url)

    async def _fetch_from_steam(self, app_id: int) -> Dict[str, Any]:
        details_url = f"https://store.steampowered.com/api/appdetails?appids={app_id}&l=english"

        try:
            details = await self._run_lookup(self._fetch_json_sync, details_url)
        except RateLimitError:
            self._rate_limit_until = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
            raise
        check_appdetails(app_id, details)
        return parse_steam_responses(app_id, details, None)

    async def _resolve_extra(self, app_id: int, kind: str, generation: int, epoch: int) -> Dict[str, Any]:
        try:
            if time.time() < self._extra_cooldowns.get(kind, 0):
                return {}
            if kind == "reviews":
                if time.time() < self._reviews_rate_limit_until:
                    return {}
                raw = await self._run_lookup(self._fetch_store_browse_reviews_sync, app_id)
                if not has_store_ratings(app_id, raw):
                    raise InvalidResponseError("Steam returned no ratings for the app")
                patch = parse_store_ratings(app_id, raw)
                if not patch["totalReviews"]:
                    # Keep the recommendations count from appdetails.
                    del patch["totalReviews"]
            elif kind == "recent":
                url = f"https://store.steampowered.com/appreviewhistogram/{app_id}?l=english"
                patch = parse_recent_reviews(await self._run_lookup(self._fetch_json_sync, url))
            else:
                raw = await self._run_lookup(self._fetch_protondb_sync, app_id)
                if not isinstance(raw, dict) or "tier" not in raw:
                    raise InvalidResponseError("ProtonDB returned no tier")
                patch = {"protondbTier": parse_protondb_tier(raw)}
        except RateLimitError:
            if kind == "reviews":
                self._reviews_rate_limit_until = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
            else:
                self._extra_cooldowns[kind] = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
            return {}
        except Exception as exc:
            decky.logger.info(f"{kind} unavailable for app {app_id}: {exc}")
            return {}

        # Re-read after awaiting. Concurrent extras must not overwrite one another
        # or extend the lifetime of the original Steam details.
        current, fresh = self._read_cache(app_id)
        if generation != self._cache_generation or not fresh or not current or current.get("status") != "ok":
            return {}
        if epoch != self._connection_epoch and current.get(kind + "Ready"):
            # A second lookup after reconnect already supplied this extra.
            return {kind + "Ready": True, **{k: current.get(k) for k in EXTRA_FIELDS[kind]}}
        patch[kind + "Ready"] = True
        current.update(patch)
        current["cached"] = False
        with self._open_cache():
            if self._db_conn is not None and generation == self._cache_generation:
                self._db_conn.execute(
                    "UPDATE game_previews SET data_json = ? WHERE app_id = ?",
                    (json.dumps(current), app_id),
                )
                self._db_conn.commit()
                self._trim_cache_locked()
        return patch

    @staticmethod
    async def _shared_request(pending: dict, key: Any, fetch: Any) -> Any:
        # Stopping a preload must not cancel an inspector request for the same app.
        task = pending.get(key)
        if task is None:
            task = asyncio.create_task(fetch())
            pending[key] = task

            def discard(completed: asyncio.Task) -> None:
                if pending.get(key) is completed:
                    pending.pop(key)

            task.add_done_callback(discard)
        return await asyncio.shield(task)

    async def get_preview_extra(self, app_id: int, kind: str) -> Dict[str, Any]:
        if not isinstance(app_id, int) or not 0 < app_id < 2147483648:
            return {}
        if kind not in EXTRA_FIELDS:
            return {}
        if kind == "recent" and not self.settings["showRecentReviews"]:
            return {}
        if kind == "protondb" and not self.settings["showCompatibilityBadges"]:
            return {}
        cached, fresh = self._read_cache(app_id)
        if not fresh or not cached or cached.get("status") != "ok":
            return {}
        if cached.get(kind + "Ready"):
            keys = EXTRA_FIELDS[kind]
            return {kind + "Ready": True, **{k: cached.get(k) for k in keys}}

        return await self._shared_request(
            self._extra_inflight, (app_id, kind),
            lambda: self._resolve_extra(app_id, kind, self._cache_generation, self._connection_epoch),
        )

    def _concurrent_success(self, key: int | str) -> Optional[Dict[str, Any]]:
        """Only stale or missing entries start a fetch. A fresh success arrived during our wait.

        A reconnect allows two requests for one key. Ignore cooldown rows here, since a miss
        can leave old details in the cache with a new timestamp.
        """
        if isinstance(key, int):
            current, fresh = self._read_cache(key, successes_only=True)
        else:
            current, fresh = self._read_hltb_cache(key, successes_only=True)
        return current if fresh and current and current.get("status") == "ok" else None

    async def _resolve_preview(
        self,
        app_id: int,
        stale_data: Optional[Dict[str, Any]],
        epoch: int,
        cache_generation: Optional[int] = None,
    ) -> Dict[str, Any]:
        now = time.time()
        if now < self._rate_limit_until:
            if stale_data is not None and (
                cache_generation is None or self._cache_generation == cache_generation
            ):
                return stale_data
            return {
                "appId": app_id,
                "status": "rate_limited",
                "title": None,
                "shortDescription": "",
                "headerImage": None,
                "genres": [],
                "metacriticScore": None,
                "reviewScoreDesc": None,
                "reviewPercent": None,
                "totalReviews": 0,
                "deckCategory": 0,
                "protondbTier": None,
                "trailer": None,
                "trailers": [],
                "screenshots": [],
                "cached": False,
            }

        try:
            parsed = await self._fetch_from_steam(app_id)
            current = self._concurrent_success(app_id)
            if current and (epoch != self._connection_epoch or parsed.get("status") != "ok"):
                return current
            saved = (current or stale_data) if (
                cache_generation is None or self._cache_generation == cache_generation
            ) else None
            # A pre-reconnect miss must not replace newer details, even with an old fallback.
            if epoch != self._connection_epoch and parsed.get("status") != "ok":
                return saved or parsed
            if saved is not None:
                if parsed.get("status") != "ok":
                    # Steam no longer lists the app, perhaps only in this region. Keep what was saved,
                    # and ask again only after the error cooldown.
                    self._write_cache(
                        app_id, self._keep_saved(saved), is_error=True, cache_generation=cache_generation,
                    )
                    return saved
                parsed = keep_saved_extras(parsed, saved)
            is_error = parsed.get("status") != "ok"
            self._write_cache(
                app_id,
                parsed,
                is_error=is_error,
                cache_generation=cache_generation,
            )
            return parsed
        except RateLimitError:
            decky.logger.warning(f"Steam rate limit hit while fetching app {app_id}")
            if current := self._concurrent_success(app_id):
                return current
            if stale_data is not None and (
                cache_generation is None or self._cache_generation == cache_generation
            ):
                return stale_data
            return {
                "appId": app_id,
                "status": "rate_limited",
                "title": None,
                "shortDescription": "",
                "headerImage": None,
                "genres": [],
                "metacriticScore": None,
                "reviewScoreDesc": None,
                "reviewPercent": None,
                "totalReviews": 0,
                "deckCategory": 0,
                "protondbTier": None,
                "trailer": None,
                "trailers": [],
                "screenshots": [],
                "cached": False,
            }
        except Exception as exc:
            decky.logger.warning(f"Failed fetching preview for app {app_id}: {exc}")
            if current := self._concurrent_success(app_id):
                return current
            if stale_data is not None and (
                cache_generation is None or self._cache_generation == cache_generation
            ):
                if isinstance(exc, OSError) and not isinstance(exc, urllib.error.HTTPError):
                    return {**stale_data, "offline": True}
                return stale_data
            error_payload = {
                "appId": app_id,
                "status": "error",
                "offline": isinstance(exc, OSError) and not isinstance(exc, urllib.error.HTTPError),
                "connectionEpoch": epoch,
                "title": None,
                "shortDescription": "",
                "headerImage": None,
                "genres": [],
                "metacriticScore": None,
                "reviewScoreDesc": None,
                "reviewPercent": None,
                "totalReviews": 0,
                "deckCategory": 0,
                "protondbTier": None,
                "trailer": None,
                "trailers": [],
                "screenshots": [],
                "cached": False,
            }
            # A request that started before the connection returned must not replace newer results.
            if epoch == self._connection_epoch:
                self._write_cache(
                    app_id,
                    error_payload,
                    is_error=True,
                    cache_generation=cache_generation,
                )
            return error_payload

    async def get_game_preview(self, app_id: int) -> Dict[str, Any]:
        """Keep the complete response for existing clients."""
        generation = self._cache_generation
        details = await self.get_preview_details(app_id, False)
        if details.get("status") != "ok" or generation != self._cache_generation:
            return details
        result = dict(details)
        extras = await asyncio.gather(*(
            self.get_preview_extra(details["appId"], kind)
            for kind in ("reviews", "protondb") if not details.get(kind + "Ready")
        ))
        for extra in extras:
            result.update(extra)
        return result

    async def get_preview_details(self, app_id: int, allow_stale: bool = True, cache_only: bool = False) -> Dict[str, Any]:
        try:
            numeric_id = int(app_id)
        except (TypeError, ValueError):
            return {"appId": 0, "status": "invalid_id", "cached": False}

        # Non-Steam shortcuts use high unsigned 32-bit IDs (>= 2^31)
        if numeric_id <= 0 or numeric_id >= 2147483648:
            return {
                "appId": numeric_id,
                "status": "non_steam",
                "title": None,
                "shortDescription": "",
                "headerImage": None,
                "genres": [],
                "metacriticScore": None,
                "reviewScoreDesc": None,
                "reviewPercent": None,
                "totalReviews": 0,
                "deckCategory": 0,
                "protondbTier": None,
                "trailer": None,
                "trailers": [],
                "screenshots": [],
                "cached": False,
            }

        cached_data, is_fresh = self._read_cache(numeric_id)
        if cached_data is not None:
            if is_fresh:
                return cached_data
            if (cached_data.get("schemaVersion") == CACHE_SCHEMA_VERSION
                    and cached_data.get("status") == "ok"):
                cached_data["stale"] = True
                if allow_stale:
                    return cached_data
            else:
                # An expired error or incompatible schema is not a usable fallback.
                cached_data = None

        if cache_only:
            return {"appId": numeric_id, "status": "error", "cached": False, "offline": True}
        return await self._shared_request(
            self._inflight, numeric_id,
            lambda: self._resolve_preview(numeric_id, cached_data, self._connection_epoch, self._cache_generation),
        )

    def _read_hltb_cache(
        self, cache_key: str, *, successes_only: bool = False,
    ) -> Tuple[Optional[Dict[str, Any]], bool]:
        row = None
        with self._open_cache():
            if self._db_conn is None:
                return None, False
            row = self._db_conn.execute(
                "SELECT CAST(data_json AS BLOB), fetched_at, is_error FROM hltb_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()

        if row is None:
            return None, False

        data_json, fetched_at, is_error = row
        if successes_only and is_error:
            return None, False
        data = parse_cached_record(data_json)
        if data is None:
            return None, False

        ttl = ERROR_CACHE_TTL_SECONDS if is_error else HLTB_CACHE_TTL_SECONDS
        if data.get("status") == "error":
            ttl = self._failure_ttl(data)
        schema_ok = data.get("schemaVersion") == HLTB_CACHE_SCHEMA_VERSION
        is_fresh = schema_ok and (time.time() - float(fetched_at)) < ttl
        data["cached"] = True
        return data, is_fresh

    def _write_hltb_cache(
        self,
        cache_key: str,
        data: Dict[str, Any],
        is_error: bool,
        cache_generation: Optional[int] = None,
    ) -> None:
        with self._open_cache():
            if self._db_conn is None:
                return
            if cache_generation is not None and self._cache_generation != cache_generation:
                return
            payload = dict(data)
            payload["cached"] = False
            payload["schemaVersion"] = HLTB_CACHE_SCHEMA_VERSION
            self._db_conn.execute(
                """
                INSERT INTO hltb_cache (cache_key, data_json, fetched_at, is_error)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    data_json = excluded.data_json,
                    fetched_at = excluded.fetched_at,
                    is_error = excluded.is_error
                """,
                (cache_key, json.dumps(payload), time.time(), 1 if is_error else 0),
            )
            self._db_conn.commit()
            self._trim_cache_locked()

    def _fetch_text_sync(self, url: str, headers: Optional[Dict[str, str]] = None) -> str:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": HLTB_USER_AGENT,
                "Accept": "*/*",
                **(headers or {}),
            },
        )
        with urllib.request.urlopen(
            req,
            timeout=REQUEST_TIMEOUT_SECONDS,
            context=self._ssl_ctx,
        ) as resp:
            return resp.read().decode("utf-8", errors="replace")

    def _post_json_sync(
        self, url: str, body: Dict[str, Any], headers: Optional[Dict[str, str]] = None
    ) -> Dict[str, Any]:
        encoded = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=encoded,
            method="POST",
            headers={
                "User-Agent": HLTB_USER_AGENT,
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Origin": "https://howlongtobeat.com",
                "Referer": "https://howlongtobeat.com/",
                **(headers or {}),
            },
        )
        with urllib.request.urlopen(
            req,
            timeout=REQUEST_TIMEOUT_SECONDS,
            context=self._ssl_ctx,
        ) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw)

    def _discover_hltb_config_sync(self) -> Tuple[str, Optional[str]]:
        if self._hltb_config is not None:
            search_url, init_url, fetched_at = self._hltb_config
            if (time.time() - fetched_at) < HLTB_CONFIG_TTL_SECONDS:
                return search_url, init_url

        discovered_search: Optional[str] = None
        discovered_init: Optional[str] = None

        try:
            homepage = self._fetch_text_sync("https://howlongtobeat.com/")
            chunk_paths = NEXT_SCRIPT_RE.findall(homepage)
            prioritized = sorted(
                dict.fromkeys(chunk_paths),
                key=lambda p: 0 if ("_app" in p or "layout" in p) else 1,
            )[:25]

            for chunk in prioritized:
                chunk_url = chunk if chunk.startswith("http") else f"https://howlongtobeat.com{chunk}"
                try:
                    js = self._fetch_text_sync(
                        chunk_url,
                        headers={"Referer": "https://howlongtobeat.com/"},
                    )
                except Exception:
                    continue

                init_match = HLTB_INIT_RE.search(js)
                if init_match:
                    discovered_init = init_match.group(1)

                api_match = HLTB_API_RE.search(js)
                if api_match:
                    candidate = api_match.group(1).rstrip("/")
                    if not candidate.endswith("/init"):
                        discovered_search = candidate

                if discovered_search is None and discovered_init is not None:
                    discovered_search = discovered_init[: -len("/init")]

                if discovered_search is not None and discovered_init is not None:
                    break
        except Exception as exc:
            decky.logger.info(f"HLTB config discovery fallback to default: {exc}")

        search_path = discovered_search or "/api/search/site"
        init_path = discovered_init or f"{search_path}/init"
        search_url = f"https://howlongtobeat.com{search_path}"
        init_url = f"https://howlongtobeat.com{init_path}"

        self._hltb_config = (search_url, init_url, time.time())
        return search_url, init_url

    def _get_hltb_auth_sync(
        self, init_url: str
    ) -> Optional[Tuple[str, Optional[str], Optional[Any]]]:
        if self._hltb_token is not None:
            token, hp_key, hp_val, fetched_at = self._hltb_token
            if (time.time() - fetched_at) < HLTB_TOKEN_TTL_SECONDS:
                return token, hp_key, hp_val

        try:
            init_raw = self._fetch_text_sync(
                f"{init_url}?t={int(time.time() * 1000)}",
                headers={
                    "Referer": "https://howlongtobeat.com/",
                    "Origin": "https://howlongtobeat.com",
                    "Accept": "application/json",
                },
            )
            init_json = json.loads(init_raw)
            if isinstance(init_json, dict) and init_json.get("token"):
                token = str(init_json["token"])
                hp_key = str(init_json["hpKey"]) if init_json.get("hpKey") else None
                hp_val = init_json.get("hpVal")
                self._hltb_token = (token, hp_key, hp_val, time.time())
                return token, hp_key, hp_val
        except Exception:
            pass
        return None

    def _hltb_allowed(self, app_id: int) -> bool:
        settings = self.settings
        return settings["hltbDisplay"] != "off" and (0 < app_id < 2147483648 or settings["hltbNonSteam"])

    def _query_hltb_sync(self, app_id: int, game_name: str) -> Dict[str, Any]:
        terms = [t for t in normalize_game_title(game_name).split(" ") if t]
        if not terms:
            return parse_hltb_entry(None)

        for attempt in range(2):
            # Only discovery and token acquisition are shared. Game searches run concurrently.
            with self._hltb_init_lock:
                search_url, init_url = self._discover_hltb_config_sync()
                auth = self._get_hltb_auth_sync(init_url) if init_url else None
                session, token_state = self._hltb_config, self._hltb_token
            extra_headers: Dict[str, str] = {}
            payload: Dict[str, Any] = {
                "searchType": "games",
                "searchTerms": terms,
                "searchPage": 1,
                "size": 20,
                "searchOptions": {
                    "games": {
                        "userId": 0,
                        "platform": "",
                        "sortCategory": "popular",
                        "rangeCategory": "main",
                        "rangeTime": {"min": None, "max": None},
                        "gameplay": {
                            "perspective": "",
                            "flow": "",
                            "genre": "",
                        },
                        "year": "",
                        "modifier": "",
                    },
                    "users": {"sortCategory": "postcount"},
                    "lists": {"sortCategory": "follows"},
                    "filter": "",
                    "sort": 0,
                    "randomizer": 0,
                },
                "useCache": True,
            }

            if auth is not None:
                token, hp_key, hp_val = auth
                extra_headers["x-auth-token"] = token
                if hp_key and hp_val is not None:
                    extra_headers["x-hp-key"] = hp_key
                    extra_headers["x-hp-val"] = str(hp_val)
                    payload[hp_key] = hp_val

            # Setup can take time. Recheck before sending the title, including on a retry.
            if not self._hltb_allowed(app_id):
                return disabled_hltb_result()
            try:
                res = self._post_json_sync(search_url, payload, headers=extra_headers)
                results = res.get("data") if isinstance(res, dict) else None
                if not isinstance(results, list):
                    raise InvalidResponseError("HowLongToBeat returned no results list")
                best = select_best_hltb_match(results, app_id, game_name)
                return parse_hltb_entry(best)
            except urllib.error.HTTPError as exc:
                if exc.code in (403, 404) and attempt == 0:
                    with self._hltb_init_lock:
                        if self._hltb_config is session and self._hltb_token is token_state:
                            self._hltb_config = None
                            self._hltb_token = None
                    continue
                raise

        return parse_hltb_entry(None)

    async def _resolve_hltb(
        self,
        cache_key: str,
        app_id: int,
        game_name: str,
        stale_data: Optional[Dict[str, Any]],
        epoch: int,
        cache_generation: Optional[int] = None,
    ) -> Dict[str, Any]:
        try:
            # Leave workers free for Steam while initialising or browsing rapidly.
            async with self._hltb_slots:
                if cache_generation is not None and cache_generation != self._cache_generation:
                    # The cache was cleared. "error" tells the frontend not to keep this answer.
                    return {**parse_hltb_entry(None), "status": "error"}
                if not self._hltb_allowed(app_id):
                    return disabled_hltb_result()
                parsed = await self._run_lookup(self._query_hltb_sync, app_id, game_name)
            if parsed.get("status") == "disabled":
                return parsed
            if epoch != self._connection_epoch or parsed.get("status") != "ok":
                if current := self._concurrent_success(cache_key):
                    return current
            saved = stale_data if stale_data is not None and (
                cache_generation is None or self._cache_generation == cache_generation
            ) else None
            if epoch != self._connection_epoch and parsed.get("status") != "ok":
                return saved or parsed
            if parsed.get("status") != "ok" and saved is not None:
                # Keep times found before if a later search misses the game, and search again
                # only after the error cooldown.
                self._write_hltb_cache(
                    cache_key, self._keep_saved(saved), is_error=True, cache_generation=cache_generation,
                )
                return saved
            self._write_hltb_cache(
                cache_key,
                parsed,
                is_error=(parsed.get("status") != "ok"),
                cache_generation=cache_generation,
            )
            return parsed
        except Exception as exc:
            # Never log the title. A non-Steam game's name is whatever the user called it, so a
            # title-only lookup is identified by a short hash of its cache key.
            label = f"app {app_id}" if app_id > 0 else (
                "title lookup " + hashlib.sha256(cache_key.encode("utf-8")).hexdigest()[:8]
            )
            decky.logger.info(f"HLTB lookup failed for {label}: {exc}")
            if current := self._concurrent_success(cache_key):
                return current
            if stale_data is not None and (
                cache_generation is None or self._cache_generation == cache_generation
            ):
                return stale_data
            err_payload = {
                "status": "error",
                "gameName": None,
                "mainHours": None,
                "mainExtraHours": None,
                "completionistHours": None,
                "allStylesHours": None,
                "connectionEpoch": epoch,
                "cached": False,
            }
            if epoch == self._connection_epoch:
                self._write_hltb_cache(
                    cache_key,
                    err_payload,
                    is_error=True,
                    cache_generation=cache_generation,
                )
            return err_payload

    async def get_hltb_time(self, app_id: int, game_name: str, cache_only: bool = False) -> Dict[str, Any]:
        norm = normalize_game_title(game_name)
        if not norm:
            return parse_hltb_entry(None)

        try:
            numeric_id = int(app_id)
        except (TypeError, ValueError):
            numeric_id = 0

        # The frontend checks both settings too, but it can ask before it has loaded them.
        # A non-Steam game is searched by its library name, which the user chose.
        if not self._hltb_allowed(numeric_id):
            return disabled_hltb_result()

        cache_key = f"{numeric_id}:{norm}" if numeric_id > 0 else f"title:{norm}"
        cached_data, is_fresh = self._read_hltb_cache(cache_key)
        if cached_data is not None and is_fresh:
            return cached_data

        if cache_only:
            return cached_data or parse_hltb_entry(None)
        # Only saved times are a fallback. If a retry fails, give it a new one-minute cooldown.
        if cached_data is not None and cached_data.get("status") != "ok":
            cached_data = None
        return await self._shared_request(
            self._hltb_inflight, cache_key,
            lambda: self._resolve_hltb(
                cache_key, numeric_id, game_name, cached_data, self._connection_epoch, self._cache_generation,
            ),
        )

    def _fetch_header_sync(self, url: str) -> Tuple[str, bytes]:
        # Only accept a bounded image from the Steam CDN URL in cached appdetails.
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != "https" or not (parsed.hostname or "").endswith(".steamstatic.com"):
            raise ValueError("Unexpected artwork host")

        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *args):
                return None

        opener = urllib.request.build_opener(NoRedirect, urllib.request.HTTPSHandler(context=self._ssl_ctx))
        with opener.open(url, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            mime = response.headers.get_content_type()
            if mime not in ("image/jpeg", "image/png", "image/webp", "image/avif"):
                raise ValueError("Unexpected header format")
            image = response.read(MAX_HEADER_BYTES + 1)
            if not image or len(image) > MAX_HEADER_BYTES:
                raise ValueError("Invalid header size")
            return mime, image

    async def _download_header(self, app_id: int, url: str, generation: int) -> Optional[Tuple[str, bytes]]:
        async with self._header_slots:
            if generation != self._cache_generation:
                return None
            try:
                mime, image = await self._run_lookup(self._fetch_header_sync, url)
                with self._open_cache():
                    if self._db_conn is None or generation != self._cache_generation:
                        return None
                    self._db_conn.execute(
                        "INSERT OR REPLACE INTO headers VALUES (?, ?, ?, ?, ?)",
                        (app_id, url, mime, image, time.time()),
                    )
                    self._db_conn.commit()
                    self._trim_cache_locked()
                return mime, image
            except Exception as exc:
                decky.logger.info(f"Header unavailable for app {app_id}: {exc}")
                return None

    async def get_header_art(self, app_id: int, cache_only: bool = False) -> Optional[str]:
        if type(app_id) is not int or not 0 < app_id < 2147483648:
            return None
        preview, _ = self._read_cache(app_id)
        url = (preview or {}).get("headerImage")
        row = None
        with self._open_cache():
            if self._db_conn is None:
                return None
            row = self._db_conn.execute(
                "SELECT url, mime, image FROM headers WHERE app_id = ?", (app_id,)
            ).fetchone()
        result = (row[1], row[2]) if row else None
        if not cache_only and url and (not row or row[0] != url):
            result = await self._shared_request(
                self._header_inflight, app_id,
                lambda: self._download_header(app_id, url, self._cache_generation),
            ) or result
        if not result:
            return None
        mime, image = result
        return f"data:{mime};base64,{base64.b64encode(image).decode('ascii')}"

    async def start_preload(self, app_ids: List[int]) -> bool:
        if self._preload_task and not self._preload_task.done():
            return False
        ids = list(dict.fromkeys(i for i in app_ids if type(i) is int and 0 < i < 2147483648))
        if not ids:
            return False
        self._preload = {"state": "running", "total": len(ids), "processed": 0, "failed": 0}
        self._preload_task = asyncio.create_task(self._preload_installed(ids))
        return True

    async def _preload_installed(self, ids: List[int]) -> None:
        progress = self._preload
        lookups = self._network_lookups
        try:
            for app_id in ids:
                # Space out requests to Steam. Saved games only let other calls run in between.
                await asyncio.sleep(1 if self._network_lookups != lookups else 0)
                lookups = self._network_lookups
                if self._rate_limit_until > time.time():
                    progress["state"] = "rate_limited"
                    return
                data = await self.get_game_preview(app_id)
                if data.get("status") == "rate_limited":
                    progress["state"] = "rate_limited"
                    return
                if data.get("offline"):
                    progress["state"] = "offline"
                    return
                if data.get("status") != "ok":
                    progress["failed"] += 1
                else:
                    await self.get_preview_extra(app_id, "recent")
                    await self.get_header_art(app_id)
                    if self.settings["hltbDisplay"] != "off" and data.get("title"):
                        await self.get_hltb_time(app_id, data["title"])
                progress["processed"] += 1
            progress["state"] = "finished"
        except Exception as exc:
            decky.logger.warning(f"Preload interrupted: {exc}")
            progress["state"] = "error"

    async def stop_preload(self) -> None:
        task = self._preload_task
        if task and not task.done():
            self._preload["state"] = "stopped"
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def clear_cache(self) -> bool:
        await self.stop_preload()
        self._preload = {"state": "idle", "total": 0, "processed": 0, "failed": 0}
        try:
            with self._open_cache():
                self._invalidate_pending_requests()
                if self._db_conn is not None:
                    self._db_conn.execute("DELETE FROM game_previews")
                    self._db_conn.execute("DELETE FROM hltb_cache")
                    self._db_conn.execute("DELETE FROM headers")
                    self._db_conn.commit()
                    try:
                        self._db_conn.execute("VACUUM")
                    except sqlite3.OperationalError:
                        pass
            with self._db_lock:
                if self._db_conn is None:
                    # The file could not be opened or moved aside earlier. Clearing may discard it.
                    self._delete_journals_locked()
                    self.db_path.unlink(missing_ok=True)
                    self._create_db_locked()
                self._damaged_db_path().unlink(missing_ok=True)
            return True
        except Exception as exc:
            decky.logger.error(f"Failed to clear preview cache: {exc}")
            return False

    async def get_cache_stats(self, installed_ids: Optional[List[int]] = None) -> Dict[str, Any]:
        entries = 0
        errors = 0
        headers = 0
        saved_games = 0
        installed_total = 0
        installed_saved = 0
        installed_headers = 0
        size_bytes = 0
        valid_installed = (
            {i for i in installed_ids if type(i) is int and 0 < i < 2147483648}
            if isinstance(installed_ids, list)
            else set()
        )
        installed_total = len(valid_installed)
        try:
            with self._open_cache():
                if self._db_conn is not None:
                    # Read all tables before assigning counts so a damaged cache replaced partway
                    # through cannot mix old and new figures.
                    previews, db_errors, hltb, db_headers = self._db_conn.execute(
                        "SELECT (SELECT COUNT(*) FROM game_previews), "
                        "(SELECT COUNT(*) FROM game_previews WHERE is_error = 1), "
                        "(SELECT COUNT(*) FROM hltb_cache), (SELECT COUNT(*) FROM headers)"
                    ).fetchone()
                    preview_rows = self._db_conn.execute(
                        "SELECT app_id, is_error, data_json FROM game_previews"
                    ).fetchall()
                    header_rows = (
                        self._db_conn.execute("SELECT app_id FROM headers").fetchall()
                        if valid_installed
                        else []
                    )

                    usable_ids = set()
                    for app_id, is_err, raw_json in preview_rows:
                        if not is_err:
                            usable_ids.add(app_id)
                            continue
                        try:
                            parsed = json.loads(raw_json) if isinstance(raw_json, str) else None
                            if isinstance(parsed, dict) and parsed.get("status") == "ok":
                                usable_ids.add(app_id)
                        except (ValueError, TypeError):
                            pass

                    entries = previews + hltb
                    errors = db_errors
                    headers = db_headers
                    saved_games = len(usable_ids)
                    if valid_installed:
                        header_ids = {row[0] for row in header_rows}
                        installed_saved = len(usable_ids & valid_installed)
                        installed_headers = len(header_ids & valid_installed)
            if self.db_path.exists():
                size_bytes = self.db_path.stat().st_size
        except Exception as exc:
            decky.logger.warning(f"Failed to read cache stats: {exc}")

        return {
            "entries": entries,
            "errors": errors,
            "sizeBytes": size_bytes,
            "headers": headers,
            "savedGames": saved_games,
            "installedTotal": installed_total,
            "installedSaved": installed_saved,
            "installedHeaders": installed_headers,
            "preload": dict(self._preload),
        }
