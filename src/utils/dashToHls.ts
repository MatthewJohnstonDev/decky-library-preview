import type { TrailerInfo } from "../types";

export interface MediaSourceLike {
  isTypeSupported?: (mimeType: string) => boolean;
}

export interface TrailerPlaybackSource {
  kind: "hls" | "dash" | "direct";
  url: string;
}

export interface VirtualHlsBundle {
  masterUrl: string;
  playlists: Map<string, string>;
}

interface ParsedSegmentTemplate {
  timescale: number;
  duration: number;
  startNumber: number;
  initialization: string | null;
  media: string | null;
  timeline: Array<{ time: number; duration: number }> | null;
}

interface ParsedRepresentation {
  id: string;
  bandwidth: number;
  width: number;
  height: number;
  mimeType: string;
  codecs: string;
  frameRate: string | null;
  baseUrl: string;
  template: ParsedSegmentTemplate | null;
}

const ISO_DURATION_RE =
  /^P(?:(\d+(?:\.\d+)?)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i;

const ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseAttributes(tagOpen: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_RE.exec(tagOpen)) !== null) {
    attrs[match[1]] = decodeXmlEntities(match[2] ?? match[3] ?? "");
  }
  return attrs;
}

function extractElements(xml: string, tagName: string): Array<{ attrs: Record<string, string>; body: string }> {
  const results: Array<{ attrs: Record<string, string>; body: string }> = [];
  const re = new RegExp(`<${tagName}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tagName}>)`, "gi");
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    results.push({
      attrs: parseAttributes(match[1] ?? ""),
      body: match[2] ?? "",
    });
  }
  return results;
}

function extractFirstBaseUrl(xml: string): string | null {
  const match = /<BaseURL\b[^>]*>([\s\S]*?)<\/BaseURL>/i.exec(xml);
  if (!match) return null;
  const text = decodeXmlEntities(match[1]).trim();
  return text || null;
}

function resolveBaseUrl(parentUrl: string, childUrl: string | null): string {
  if (!childUrl) return parentUrl;
  try {
    return new URL(childUrl, parentUrl).href;
  } catch {
    return parentUrl;
  }
}

function parseSegmentTimeline(templateBody: string): Array<{ time: number; duration: number }> | null {
  const timelineEls = extractElements(templateBody, "SegmentTimeline");
  if (!timelineEls.length) return null;
  const sEls = extractElements(timelineEls[0].body, "S");
  if (!sEls.length) return null;

  const entries: Array<{ time: number; duration: number }> = [];
  let cursor = 0;
  for (const sEl of sEls) {
    const duration = Number(sEl.attrs.d);
    if (!Number.isFinite(duration) || duration <= 0) continue;
    if (sEl.attrs.t !== undefined) {
      const explicitTime = Number(sEl.attrs.t);
      if (Number.isFinite(explicitTime) && explicitTime >= 0) {
        cursor = explicitTime;
      }
    }
    const repeat = sEl.attrs.r !== undefined ? Number(sEl.attrs.r) : 0;
    const count = Number.isFinite(repeat) && repeat >= 0 ? Math.min(Math.floor(repeat) + 1, 2000) : 1;
    for (let i = 0; i < count; i += 1) {
      entries.push({ time: cursor, duration });
      cursor += duration;
    }
  }
  return entries.length > 0 ? entries : null;
}

function parseSegmentTemplate(
  xml: string,
  inherited: ParsedSegmentTemplate | null
): ParsedSegmentTemplate | null {
  const els = extractElements(xml, "SegmentTemplate");
  if (!els.length) return inherited;
  const el = els[0];
  const timescale = Number(el.attrs.timescale) || inherited?.timescale || 1;
  const duration = Number(el.attrs.duration) || inherited?.duration || 0;
  const startNumber =
    el.attrs.startNumber !== undefined
      ? Number(el.attrs.startNumber)
      : inherited?.startNumber ?? 1;
  const initialization = el.attrs.initialization ?? inherited?.initialization ?? null;
  const media = el.attrs.media ?? inherited?.media ?? null;
  const timeline = parseSegmentTimeline(el.body) ?? inherited?.timeline ?? null;

  return {
    timescale: Number.isFinite(timescale) && timescale > 0 ? timescale : 1,
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    startNumber: Number.isFinite(startNumber) ? Math.floor(startNumber) : 1,
    initialization,
    media,
    timeline,
  };
}

function expandTemplate(
  template: string,
  repId: string,
  bandwidth: number,
  segNumber: number,
  segTime: number
): string {
  return template.replace(
    /\$\$|\$(RepresentationID|Bandwidth|Number|Time)(?:%0(\d+)d)?\$/g,
    (token, field: string | undefined, padWidth: string | undefined) => {
      if (token === "$$") return "$";
      let raw: string;
      if (field === "RepresentationID") raw = repId;
      else if (field === "Bandwidth") raw = String(bandwidth);
      else if (field === "Number") raw = String(segNumber);
      else if (field === "Time") raw = String(segTime);
      else return token;
      if (padWidth) {
        const width = parseInt(padWidth, 10);
        if (Number.isFinite(width) && width > 0) {
          return raw.padStart(width, "0");
        }
      }
      return raw;
    }
  );
}

function parseFrameRate(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes("/")) {
    const [numStr, denStr] = trimmed.split("/");
    const num = Number(numStr);
    const den = Number(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0) {
      return Number((num / den).toFixed(3)).toString();
    }
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? Number(value.toFixed(3)).toString() : null;
}

export function parseIsoDuration(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "P" || trimmed === "PT") return null;
  const match = ISO_DURATION_RE.exec(trimmed);
  if (!match) return null;
  const days = Number(match[1] || 0);
  const hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  const seconds = Number(match[4] || 0);
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) && total > 0 ? total : null;
}

/**
 * Derive Steam's AV1 DASH manifest URL when a cached trailer only stored the H.264 URLs.
 */
export function resolveDashAv1Url(trailer: TrailerInfo | null | undefined): string | null {
  if (!trailer) return null;
  if (trailer.dashAv1Url) return trailer.dashAv1Url;
  if (trailer.dashUrl && /\/dash_h264\.mpd(?:[?#]|$)/.test(trailer.dashUrl)) {
    return trailer.dashUrl.replace(/\/dash_h264\.mpd(?=[?#]|$)/, "/dash_av1.mpd");
  }
  if (trailer.hlsUrl && /\/hls_264_master\.m3u8(?:[?#]|$)/.test(trailer.hlsUrl)) {
    return trailer.hlsUrl.replace(/\/hls_264_master\.m3u8(?=[?#]|$)/, "/dash_av1.mpd");
  }
  return null;
}

export function isH264MseSupported(mediaSource?: MediaSourceLike | null): boolean {
  if (!mediaSource || typeof mediaSource.isTypeSupported !== "function") {
    return true;
  }
  try {
    return (
      mediaSource.isTypeSupported('video/mp4;codecs="avc1.640029"') ||
      mediaSource.isTypeSupported('video/mp4;codecs="avc1.4d401f"')
    );
  } catch {
    return true;
  }
}

export function isAv1MseSupported(mediaSource?: MediaSourceLike | null): boolean {
  if (!mediaSource || typeof mediaSource.isTypeSupported !== "function") {
    return false;
  }
  try {
    return mediaSource.isTypeSupported('video/mp4;codecs="av01.0.04M.08"');
  } catch {
    return false;
  }
}

/**
 * Order trailer playback sources for the current CEF/browser codec capabilities.
 * Keeps H.264 HLS first when supported (hardware-decoded on LCD Steam Deck),
 * and immediately prefers AV1 DASH when H.264 MSE decoding is unavailable.
 */
export function selectTrailerSources(
  trailer: TrailerInfo | null | undefined,
  mediaSource?: MediaSourceLike | null
): TrailerPlaybackSource[] {
  if (!trailer) return [];
  const hlsUrl = trailer.hlsUrl || null;
  const dashAv1Url = resolveDashAv1Url(trailer);
  const directUrl = trailer.mp4Url || trailer.webmUrl || null;

  const h264Supported = isH264MseSupported(mediaSource);
  const av1Supported = isAv1MseSupported(mediaSource);
  const sources: TrailerPlaybackSource[] = [];

  if (!h264Supported && dashAv1Url && av1Supported) {
    sources.push({ kind: "dash", url: dashAv1Url });
    if (hlsUrl) sources.push({ kind: "hls", url: hlsUrl });
  } else {
    if (hlsUrl) sources.push({ kind: "hls", url: hlsUrl });
    if (dashAv1Url) sources.push({ kind: "dash", url: dashAv1Url });
  }

  if (directUrl) {
    sources.push({ kind: "direct", url: directUrl });
  }

  return sources;
}

function buildMediaPlaylist(
  rep: ParsedRepresentation,
  totalDuration: number | null
): string | null {
  const tpl = rep.template;
  if (!tpl || !tpl.media) return null;

  const segments: Array<{ duration: number; uri: string }> = [];
  if (tpl.timeline && tpl.timeline.length > 0) {
    for (let i = 0; i < tpl.timeline.length; i += 1) {
      const entry = tpl.timeline[i];
      const durSec = entry.duration / tpl.timescale;
      if (!Number.isFinite(durSec) || durSec <= 0) continue;
      const expanded = expandTemplate(
        tpl.media,
        rep.id,
        rep.bandwidth,
        tpl.startNumber + i,
        entry.time
      );
      segments.push({
        duration: durSec,
        uri: resolveBaseUrl(rep.baseUrl, expanded),
      });
    }
  } else if (tpl.duration > 0 && totalDuration && totalDuration > 0) {
    const segDurSec = tpl.duration / tpl.timescale;
    if (!Number.isFinite(segDurSec) || segDurSec <= 0) return null;
    const fullCount = Math.floor(totalDuration / segDurSec);
    const remainder = totalDuration - fullCount * segDurSec;
    const includeRemainder = remainder >= 0.05 || fullCount === 0;
    const totalSegments = Math.min(fullCount + (includeRemainder ? 1 : 0), 2000);

    for (let i = 0; i < totalSegments; i += 1) {
      const isLastPartial = includeRemainder && i === totalSegments - 1 && remainder >= 0.05;
      const durSec = isLastPartial ? remainder : segDurSec;
      const expanded = expandTemplate(
        tpl.media,
        rep.id,
        rep.bandwidth,
        tpl.startNumber + i,
        i * tpl.duration
      );
      segments.push({
        duration: durSec,
        uri: resolveBaseUrl(rep.baseUrl, expanded),
      });
    }
  }

  if (!segments.length) return null;

  const maxSegDur = Math.max(1, Math.ceil(Math.max(...segments.map((s) => s.duration))));
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    `#EXT-X-TARGETDURATION:${maxSegDur}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
  ];

  if (tpl.initialization) {
    const initExpanded = expandTemplate(tpl.initialization, rep.id, rep.bandwidth, tpl.startNumber, 0);
    const initUrl = resolveBaseUrl(rep.baseUrl, initExpanded);
    lines.push(`#EXT-X-MAP:URI="${initUrl}"`);
  }

  for (const seg of segments) {
    const durText = Number(seg.duration.toFixed(3)).toString();
    lines.push(`#EXTINF:${durText},`);
    lines.push(seg.uri);
  }
  lines.push("#EXT-X-ENDLIST");
  return lines.join("\n");
}

function isRepSupported(
  rep: ParsedRepresentation,
  isTypeSupported?: (mimeType: string) => boolean
): boolean {
  if (!isTypeSupported || !rep.mimeType) return true;
  const fullMime = rep.codecs ? `${rep.mimeType};codecs="${rep.codecs}"` : rep.mimeType;
  try {
    return isTypeSupported(fullMime);
  } catch {
    return true;
  }
}

/**
 * Translate a static CMAF/fMP4 DASH MPD (such as Steam's dash_av1.mpd) into
 * virtual HLS v7 master + media playlists so the bundled hls.js player can play it.
 */
export function dashMpdToHlsPlaylists(
  mpdXml: string,
  mpdUrl: string,
  isTypeSupported?: (mimeType: string) => boolean
): VirtualHlsBundle | null {
  const mpdEls = extractElements(mpdXml, "MPD");
  if (!mpdEls.length) return null;
  const mpd = mpdEls[0];

  const periodEls = extractElements(mpd.body, "Period");
  const period = periodEls[0];
  const periodBody = period ? period.body : mpd.body;

  const totalDuration =
    parseIsoDuration(mpd.attrs.mediaPresentationDuration) ??
    parseIsoDuration(period?.attrs.duration);

  const mpdBase = resolveBaseUrl(mpdUrl, extractFirstBaseUrl(mpd.body));
  const periodBase = period ? resolveBaseUrl(mpdBase, extractFirstBaseUrl(periodBody)) : mpdBase;

  const adaptationSets = extractElements(periodBody, "AdaptationSet");
  const videoReps: ParsedRepresentation[] = [];
  const audioReps: ParsedRepresentation[] = [];

  for (const set of adaptationSets) {
    const setBase = resolveBaseUrl(periodBase, extractFirstBaseUrl(set.body));
    const setTemplate = parseSegmentTemplate(set.body, null);
    const setMime = set.attrs.mimeType || "";
    const setContentType = (set.attrs.contentType || "").toLowerCase();
    const setCodecs = set.attrs.codecs || "";
    const setFrameRate = parseFrameRate(set.attrs.frameRate);

    const repEls = extractElements(set.body, "Representation");
    for (const repEl of repEls) {
      const id = repEl.attrs.id;
      if (!id) continue;
      const mimeType = repEl.attrs.mimeType || setMime;
      const isVideo = setContentType === "video" || mimeType.startsWith("video/");
      const isAudio = setContentType === "audio" || mimeType.startsWith("audio/");
      if (!isVideo && !isAudio) continue;

      const rep: ParsedRepresentation = {
        id,
        bandwidth: Math.max(1, Number(repEl.attrs.bandwidth) || 1),
        width: Number(repEl.attrs.width) || Number(set.attrs.width) || 0,
        height: Number(repEl.attrs.height) || Number(set.attrs.height) || 0,
        mimeType,
        codecs: repEl.attrs.codecs || setCodecs,
        frameRate: parseFrameRate(repEl.attrs.frameRate) ?? setFrameRate,
        baseUrl: resolveBaseUrl(setBase, extractFirstBaseUrl(repEl.body)),
        template: parseSegmentTemplate(repEl.body, setTemplate),
      };

      if (isVideo) videoReps.push(rep);
      else if (isAudio) audioReps.push(rep);
    }
  }

  const supportedVideos = videoReps.filter((rep) => isRepSupported(rep, isTypeSupported));
  if (!supportedVideos.length) return null;

  const supportedAudios = audioReps.filter((rep) => isRepSupported(rep, isTypeSupported));
  const chosenAudio = supportedAudios[0] ?? null;

  const playlists = new Map<string, string>();
  const masterUrl = resolveBaseUrl(mpdUrl, "__dlp_dash_master.m3u8");
  const masterLines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-INDEPENDENT-SEGMENTS",
  ];

  let activeAudio: ParsedRepresentation | null = null;
  if (chosenAudio) {
    const audioPlaylist = buildMediaPlaylist(chosenAudio, totalDuration);
    if (audioPlaylist) {
      const audioUrl = resolveBaseUrl(mpdUrl, `__dlp_dash_audio_${encodeURIComponent(chosenAudio.id)}.m3u8`);
      playlists.set(audioUrl, audioPlaylist);
      masterLines.push(
        `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Default",AUTOSELECT=YES,DEFAULT=YES,URI="${audioUrl}"`
      );
      activeAudio = chosenAudio;
    }
  }

  let addedVideos = 0;
  for (const videoRep of supportedVideos) {
    const videoPlaylist = buildMediaPlaylist(videoRep, totalDuration);
    if (!videoPlaylist) continue;
    const videoUrl = resolveBaseUrl(mpdUrl, `__dlp_dash_video_${encodeURIComponent(videoRep.id)}.m3u8`);
    playlists.set(videoUrl, videoPlaylist);

    const attrs: string[] = [`BANDWIDTH=${Math.round(videoRep.bandwidth)}`];
    const codecs = [videoRep.codecs, activeAudio?.codecs].filter(Boolean).join(",");
    if (codecs) attrs.push(`CODECS="${codecs}"`);
    if (videoRep.width > 0 && videoRep.height > 0) {
      attrs.push(`RESOLUTION=${Math.round(videoRep.width)}x${Math.round(videoRep.height)}`);
    }
    if (videoRep.frameRate) attrs.push(`FRAME-RATE=${videoRep.frameRate}`);
    if (activeAudio) attrs.push('AUDIO="audio"');

    masterLines.push(`#EXT-X-STREAM-INF:${attrs.join(",")}`);
    masterLines.push(videoUrl);
    addedVideos += 1;
  }

  if (addedVideos === 0) return null;

  playlists.set(masterUrl, masterLines.join("\n"));
  return { masterUrl, playlists };
}
