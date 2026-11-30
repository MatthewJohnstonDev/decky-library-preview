export const PREVIEW_STYLE_ELEMENT_ID = "decky-library-preview-styles";

export const PREVIEW_STYLES = `
#decky-library-preview-root {
  position: fixed;
  inset: 0;
  pointer-events: none !important;
  z-index: 99999;
  overflow: hidden;
  font-family: "Motiva Sans", "Segoe UI", Arial, sans-serif;
}

.dlp-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(7, 10, 15, 0.52);
  pointer-events: none !important;
  opacity: 0;
  animation: dlp-backdrop-enter 180ms ease forwards;
}

@keyframes dlp-backdrop-enter {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.dlp-card {
  position: fixed;
  display: flex;
  flex-direction: column;
  pointer-events: none !important;
  border-radius: 10px;
  overflow: hidden;
  background: linear-gradient(165deg, rgba(24, 30, 41, 0.97) 0%, rgba(15, 19, 27, 0.98) 100%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow:
    0 22px 54px rgba(0, 0, 0, 0.72),
    0 0 0 1px rgba(102, 192, 244, 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(18px);
  color: #e6edf5;
  opacity: 0;
  transform: scale(0.92);
  animation: dlp-card-enter 210ms cubic-bezier(0.2, 0.85, 0.3, 1) forwards;
  will-change: transform, opacity;
}

.dlp-card-hidden {
  opacity: 0 !important;
  visibility: hidden !important;
  animation: none !important;
  pointer-events: none !important;
}

@keyframes dlp-card-enter {
  from {
    opacity: 0;
    transform: scale(0.92) translateY(6px);
  }
  to {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

.dlp-media {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #0b0e14;
  overflow: hidden;
  flex: 0 1 auto;
  min-height: 115px;
}

.dlp-card-fixed-height .dlp-media {
  flex: 1 1 auto;
  min-height: 120px;
  aspect-ratio: auto;
}

.dlp-poster {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.dlp-poster-fallback {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  text-align: center;
  background: radial-gradient(circle at 25% 25%, #233349 0%, #101620 75%);
  color: rgba(230, 237, 245, 0.72);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.dlp-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 280ms ease;
  background: #000;
}

.dlp-video.dlp-video-ready {
  opacity: 1;
}

.dlp-media-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    to bottom,
    rgba(11, 14, 20, 0.05) 45%,
    rgba(15, 19, 27, 0.92) 100%
  );
  pointer-events: none;
}

.dlp-trailer-badge {
  position: absolute;
  top: 10px;
  right: 10px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(11, 14, 20, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #c5d4e6;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  display: flex;
  align-items: center;
  gap: 5px;
}

.dlp-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #66c0f4;
  box-shadow: 0 0 8px #66c0f4;
}

.dlp-body {
  flex: 0 0 auto;
  min-height: 0;
  padding: 12px 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dlp-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.dlp-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.25;
  color: #ffffff;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dlp-year {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  color: #8f98a0;
  padding-top: 2px;
}

.dlp-meta-stack {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dlp-meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.dlp-review-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 5px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.2;
}

.dlp-review-positive {
  background: rgba(102, 192, 244, 0.16);
  border: 1px solid rgba(102, 192, 244, 0.42);
  color: #7cd0ff;
}

.dlp-review-mixed {
  background: rgba(185, 160, 116, 0.18);
  border: 1px solid rgba(185, 160, 116, 0.45);
  color: #e0c796;
}

.dlp-review-negative {
  background: rgba(195, 79, 64, 0.2);
  border: 1px solid rgba(195, 79, 64, 0.48);
  color: #f08a7c;
}

.dlp-review-neutral {
  background: rgba(143, 152, 160, 0.15);
  border: 1px solid rgba(143, 152, 160, 0.35);
  color: #b8c2cc;
}

.dlp-review-count {
  font-weight: 400;
  opacity: 0.85;
}

.dlp-metacritic {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  background: rgba(102, 204, 51, 0.18);
  border: 1px solid rgba(102, 204, 51, 0.45);
  color: #8ee65c;
}

.dlp-metacritic-mid {
  background: rgba(255, 204, 51, 0.18);
  border-color: rgba(255, 204, 51, 0.45);
  color: #ffd966;
}

.dlp-metacritic-low {
  background: rgba(255, 77, 77, 0.18);
  border-color: rgba(255, 77, 77, 0.45);
  color: #ff8585;
}

.dlp-genre-tag {
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.07);
  color: #b8c2cc;
  font-size: 11px;
  line-height: 1.3;
}

.dlp-hltb-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 5px;
  background: rgba(139, 92, 246, 0.18);
  border: 1px solid rgba(167, 139, 250, 0.42);
  color: #d8c8ff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
}

.dlp-description {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.42;
  color: #c7d1dc;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dlp-achievements {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.dlp-ach-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  line-height: 1.2;
}

.dlp-ach-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #c5d4e6;
  font-weight: 600;
}

.dlp-ach-percent {
  color: #66c0f4;
  font-weight: 800;
}

.dlp-ach-bar {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;
}

.dlp-ach-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #4b9ce2 0%, #66c0f4 100%);
  transition: width 220ms ease;
}

.dlp-ach-complete {
  border-color: rgba(255, 215, 94, 0.35);
  background: rgba(255, 215, 94, 0.08);
}

.dlp-ach-complete .dlp-ach-label,
.dlp-ach-complete .dlp-ach-percent {
  color: #ffd75e;
}

.dlp-ach-complete .dlp-ach-fill {
  background: linear-gradient(90deg, #e6b800 0%, #ffd75e 100%);
}

.dlp-footer {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 11px;
  color: #8f98a0;
}

.dlp-footer-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.dlp-action-btn {
  pointer-events: auto !important;
  cursor: pointer;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border: none;
  border-radius: 5px;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
  transition: transform 120ms ease, filter 120ms ease;
}

.dlp-action-btn:hover {
  filter: brightness(1.12);
  transform: translateY(-1px);
}

.dlp-action-btn:active {
  transform: scale(0.97);
}

.dlp-action-play {
  background: linear-gradient(135deg, #59bf40 0%, #3d9a2b 100%);
}

.dlp-action-install {
  background: linear-gradient(135deg, #2d8ceb 0%, #1b65b8 100%);
}

.dlp-action-store {
  background: linear-gradient(135deg, #2a475e 0%, #1b344a 100%);
  border: 1px solid rgba(102, 192, 244, 0.35);
}

.dlp-badge-key {
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font-size: 9px;
  font-weight: 800;
}

.dlp-compat-overlay {
  position: absolute;
  left: 10px;
  bottom: 10px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  pointer-events: none;
}

.dlp-deck-badge {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1.5px solid rgba(11, 14, 20, 0.85);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.65);
}

.dlp-deck-badge-verified {
  background: #59bf40;
}

.dlp-deck-badge-playable {
  background: #f0b429;
}

.dlp-deck-badge-unsupported {
  background: #4b535e;
}

.dlp-proton-badge {
  height: 24px;
  padding: 0 9px 0 7px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.04em;
  line-height: 1;
  text-transform: uppercase;
  border: 1px solid rgba(11, 14, 20, 0.72);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.65);
  box-sizing: border-box;
}

.dlp-proton-platinum {
  background: linear-gradient(135deg, #dceeff 0%, #a5bed8 100%);
  color: #0e141b;
}

.dlp-proton-gold {
  background: linear-gradient(135deg, #f3d76b 0%, #cfa832 100%);
  color: #0e141b;
}

.dlp-proton-silver {
  background: linear-gradient(135deg, #cfd6dd 0%, #99a3ad 100%);
  color: #0e141b;
}

.dlp-proton-bronze {
  background: linear-gradient(135deg, #d68d46 0%, #b36624 100%);
  color: #ffffff;
}

.dlp-proton-borked {
  background: linear-gradient(135deg, #d94c4c 0%, #a82828 100%);
  color: #ffffff;
}

.dlp-proton-native {
  background: linear-gradient(135deg, #59bf40 0%, #3d9a2b 100%);
  color: #ffffff;
}

.dlp-action-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.28);
  border: 1px solid rgba(255, 255, 255, 0.35);
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1;
}

.dlp-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.dlp-installed-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #59bf40;
}

.dlp-shimmer {
  height: 12px;
  border-radius: 4px;
  background: linear-gradient(
    90deg,
    rgba(255, 255, 255, 0.05) 25%,
    rgba(255, 255, 255, 0.12) 50%,
    rgba(255, 255, 255, 0.05) 75%
  );
  background-size: 200% 100%;
  animation: dlp-shimmer-anim 1.2s infinite linear;
}

@keyframes dlp-shimmer-anim {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

@media (max-height: 850px) {
  .dlp-body {
    padding: 10px 12px 11px;
    gap: 6px;
  }
  .dlp-meta-stack {
    gap: 4px;
  }
  .dlp-footer {
    padding-top: 6px;
  }
}
`;
