export const PREVIEW_STYLE_ELEMENT_ID = "decky-library-preview-styles";

export function buildPreviewStyles(splitActiveCss = ""): string {
  return `${splitActiveCss}\n${PREVIEW_STYLES}`;
}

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
  background: rgba(7, 10, 15, 0.48);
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

.dlp-prompt-pill {
  position: fixed;
  right: 22px;
  bottom: 58px;
  max-width: 340px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(15, 20, 29, 0.88);
  border: 1px solid rgba(102, 192, 244, 0.34);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
  color: #dce6f2;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  pointer-events: none !important;
  opacity: 0;
  transform: translateY(6px);
  animation: dlp-prompt-enter 160ms ease forwards;
}

.dlp-prompt-title {
  color: #93a4b8;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@keyframes dlp-prompt-enter {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.dlp-card {
  position: fixed;
  display: flex;
  flex-direction: column;
  pointer-events: none !important;
  border-radius: 11px;
  overflow: hidden;
  background: linear-gradient(165deg, rgba(22, 29, 40, 0.97) 0%, rgba(13, 17, 25, 0.985) 100%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow:
    0 20px 52px rgba(0, 0, 0, 0.75),
    0 0 0 1px rgba(102, 192, 244, 0.16),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: #e6edf5;
  opacity: 0;
  transform: scale(0.95);
  animation: dlp-card-enter 190ms cubic-bezier(0.2, 0.85, 0.3, 1) forwards;
  will-change: transform, opacity;
}

.dlp-card-docked {
  flex-direction: row;
  align-items: stretch;
  transition: top 180ms cubic-bezier(0.2, 0.85, 0.3, 1);
  transform: none;
  animation: dlp-dock-fade-in 160ms ease forwards;
}

.dlp-card-split {
  flex-direction: column;
  border-radius: 0;
  border: none;
  border-left: 1px solid rgba(255, 255, 255, 0.12);
  background: linear-gradient(180deg, #171e2b 0%, #0e131d 100%);
  box-shadow: -14px 0 36px rgba(0, 0, 0, 0.45);
  transform: translateX(16px);
  animation: dlp-split-enter 180ms cubic-bezier(0.2, 0.85, 0.3, 1) forwards;
}

@keyframes dlp-split-enter {
  from {
    opacity: 0;
    transform: translateX(16px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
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
    transform: scale(0.95) translateY(5px);
  }
  to {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

@keyframes dlp-dock-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.dlp-media {
  position: relative;
  width: 100%;
  aspect-ratio: var(--dlp-media-aspect, 16 / 9);
  background: #0b0e14;
  overflow: hidden;
  flex: 0 1 auto;
  min-height: 115px;
}

.dlp-card-docked .dlp-media {
  width: clamp(280px, 44%, 376px);
  height: 100%;
  flex: 0 0 auto;
  aspect-ratio: auto;
  min-height: 0;
  border-right: 1px solid rgba(255, 255, 255, 0.08);
}

.dlp-card-split .dlp-media {
  width: 100%;
  aspect-ratio: 16 / 9;
  flex: 0 0 auto;
  min-height: 150px;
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
  font-size: 16px;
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
  transition: opacity 260ms ease;
  background: #0b0e14;
}

.dlp-video.dlp-video-ready {
  opacity: 1;
}

.dlp-trailer-badge {
  position: absolute;
  top: 9px;
  right: 9px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(11, 14, 20, 0.76);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #d0dfef;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  display: flex;
  align-items: center;
  gap: 5px;
  opacity: 0.94;
  transition: opacity 320ms ease;
}

.dlp-trailer-badge.dlp-trailer-badge-faded {
  opacity: 0;
}

.dlp-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #66c0f4;
  box-shadow: 0 0 8px #66c0f4;
}

.dlp-body {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding: 12px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.dlp-card-docked .dlp-body {
  padding: 13px 16px 11px;
  justify-content: space-between;
  gap: 6px;
}

.dlp-card-split .dlp-body {
  padding: 15px 18px 16px;
  justify-content: flex-start;
  gap: 12px;
}

.dlp-card-split .dlp-body-top {
  flex: 1 1 auto;
  min-height: 0;
  gap: 10px;
}

.dlp-card-split .dlp-title {
  font-size: 19px;
  line-height: 1.22;
  -webkit-line-clamp: 2;
}

.dlp-subtitle {
  font-size: 11.5px;
  font-weight: 500;
  color: #8b9bb0;
  margin-top: -4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dlp-card-split .dlp-stat-strip {
  font-size: 12px;
  gap: 5px 7px;
}

.dlp-desc-scroll-viewport {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  position: relative;
}

.dlp-desc-mask-top {
  -webkit-mask-image: linear-gradient(
    to bottom,
    #000 0%,
    #000 calc(100% - 22px),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    #000 0%,
    #000 calc(100% - 22px),
    transparent 100%
  );
}

.dlp-desc-mask-mid {
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    #000 14px,
    #000 calc(100% - 22px),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    #000 14px,
    #000 calc(100% - 22px),
    transparent 100%
  );
}

.dlp-desc-mask-bottom {
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    #000 14px,
    #000 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    #000 14px,
    #000 100%
  );
}

.dlp-card-split .dlp-description-split {
  display: block;
  -webkit-line-clamp: unset;
  -webkit-box-orient: initial;
  overflow: visible;
  font-size: 13px;
  line-height: 1.54;
  color: #d2dce6;
  padding-bottom: 4px;
  will-change: transform, opacity;
}

.dlp-card-split .dlp-footer-stack {
  flex: 0 0 auto;
  margin-top: 0;
}

.dlp-card-split .dlp-hints-bar {
  padding-top: 8px;
  font-size: 11px;
}

.dlp-footer-bar-hints {
  position: fixed;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 16px;
  pointer-events: none !important;
  overflow: hidden;
  color: #dcdedf;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  box-sizing: border-box;
  padding-right: 14px;
  opacity: 0;
  animation: dlp-dock-fade-in 140ms ease forwards;
}

.dlp-footer-bar-hints::after {
  content: "";
  position: absolute;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 1px;
  height: 16px;
  background: rgba(255, 255, 255, 0.16);
}

.dlp-footer-bar-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  flex-shrink: 0;
}

.dlp-footer-bar-key {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #dcdedf;
  color: #141922;
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: 0;
  box-sizing: border-box;
}

.dlp-body-top {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
}

.dlp-header-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.dlp-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.22;
  color: #ffffff;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dlp-card:not(.dlp-card-docked) .dlp-title {
  -webkit-line-clamp: 2;
}

.dlp-year {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  color: #8f98a0;
}

.dlp-stat-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 7px;
  font-size: 11.5px;
  line-height: 1.3;
  color: #b7c5d3;
}

.dlp-stat-sep {
  color: rgba(255, 255, 255, 0.24);
  font-weight: 700;
}

.dlp-review-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 700;
}

.dlp-review-positive {
  color: #7cd0ff;
}

.dlp-review-mixed {
  color: #e4c78c;
}

.dlp-review-negative {
  color: #f08a7c;
}

.dlp-review-neutral {
  color: #9ba8b6;
  font-weight: 600;
}

.dlp-review-count {
  font-weight: 500;
  color: #8f9ead;
}

.dlp-metacritic {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 10.5px;
  font-weight: 800;
  white-space: nowrap;
  background: rgba(102, 204, 51, 0.16);
  color: #8ee65c;
}

.dlp-metacritic-mid {
  background: rgba(255, 204, 51, 0.16);
  color: #ffd966;
}

.dlp-metacritic-low {
  background: rgba(255, 77, 77, 0.16);
  color: #ff8585;
}

.dlp-hltb-text {
  color: #cfc2ff;
  font-weight: 600;
  white-space: nowrap;
}

.dlp-library-status {
  color: #93a7bc;
  font-weight: 500;
  white-space: nowrap;
}

.dlp-genre-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.dlp-genre-tag {
  padding: 1px 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.06);
  color: #a8b6c4;
  font-size: 10.5px;
  line-height: 1.35;
}

.dlp-description {
  margin: 0;
  font-size: 12.2px;
  line-height: 1.42;
  color: #c5d1dd;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dlp-footer-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: auto;
}

.dlp-achievements {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10.5px;
  color: #b4c4d6;
}

.dlp-ach-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  font-weight: 600;
}

.dlp-ach-bar {
  flex: 1 1 auto;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.11);
  overflow: hidden;
  min-width: 48px;
}

.dlp-ach-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #4b9ce2 0%, #66c0f4 100%);
  transition: width 220ms ease;
}

.dlp-ach-percent {
  color: #66c0f4;
  font-weight: 800;
  white-space: nowrap;
}

.dlp-ach-complete .dlp-ach-label,
.dlp-ach-complete .dlp-ach-percent {
  color: #ffd75e;
}

.dlp-ach-complete .dlp-ach-fill {
  background: linear-gradient(90deg, #e6b800 0%, #ffd75e 100%);
}

.dlp-hints-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding-top: 5px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 10.5px;
  color: #8f9ead;
}

.dlp-hint-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.dlp-badge-key {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1.25;
}

.dlp-compat-overlay {
  position: absolute;
  left: 9px;
  bottom: 9px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  pointer-events: none;
}

.dlp-deck-badge {
  width: 23px;
  height: 23px;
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
  height: 23px;
  padding: 0 8px 0 6px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 9.5px;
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

.dlp-shimmer {
  height: 11px;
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
    padding: 10px 13px 10px;
    gap: 5px;
  }
}
`;
