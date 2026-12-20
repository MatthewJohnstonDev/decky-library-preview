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

/* Only the controls take clicks. Empty space still belongs to Steam. */
.dlp-action {
  appearance: none;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  cursor: pointer;
  pointer-events: auto;
}

.dlp-action:disabled { pointer-events: none; }

.dlp-action:hover, .dlp-action:focus-visible {
  color: #fff;
  background-color: #3d5267;
}

.dlp-action:active { background-color: #1a77ac; }

.dlp-keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  box-sizing: border-box;
  min-width: 2em;
  padding: 0 .8ch;
  border: 2px solid #fff;
  border-bottom-color: #898c90;
  border-radius: .2em;
  background: #fff;
  color: #23262e;
  font-family: inherit;
  font-size: calc(10px * var(--dlp-scale, 1));
  font-weight: 800;
  letter-spacing: normal;
  line-height: 1.7;
  text-transform: none;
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
  opacity: 0;
  transform: translateY(6px);
  animation: dlp-prompt-enter 160ms ease forwards;
}

.dlp-prompt-title {
  color: #93a4b8;
  font-weight: 500;
}

.dlp-prompt-pill > span:last-child {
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
  overflow: hidden;
  color: #e6edf5;
  opacity: 0;
  will-change: transform, opacity;
}

.dlp-card-split {
  border-radius: 0;
  border: none;
  box-sizing: border-box;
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

@keyframes dlp-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.dlp-media {
  position: relative;
  align-self: center;
  background: #0b0e14;
  overflow: hidden;
  flex: 0 0 auto;
  min-height: 0;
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
  font-size: calc(16px * var(--dlp-scale, 1));
  font-weight: 700;
  letter-spacing: 0.02em;
}

.dlp-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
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
  font-size: calc(10px * var(--dlp-scale, 1));
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  display: flex;
  align-items: center;
  gap: 5px;
  opacity: 0.94;
  transition: opacity 320ms ease;
}

.dlp-trailer-badge.dlp-trailer-badge-faded:not(:hover) {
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
  box-sizing: border-box;
  min-height: 100%;
  overflow-wrap: anywhere;
  padding: calc(15px * var(--dlp-scale)) min(5%, calc(18px * var(--dlp-scale))) calc(16px * var(--dlp-scale));
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 12px;
}

.dlp-body-top {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  gap: calc(10px * var(--dlp-scale));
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
  overflow-wrap: anywhere;
  font-size: calc(19px * var(--dlp-scale, 1));
  font-weight: 700;
  line-height: 1.22;
  color: #ffffff;
}

.dlp-facts {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: baseline;
  gap: calc(8px * var(--dlp-scale)) calc(12px * var(--dlp-scale));
  margin: 0;
  font-size: calc(12px * var(--dlp-scale, 1));
  line-height: 1.4;
  color: #b7c5d3;
}

.dlp-facts:not(:last-child) {
  padding-bottom: calc(11px * var(--dlp-scale));
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
}

.dlp-fact-label {
  font-size: calc(9.5px * var(--dlp-scale, 1));
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
  color: #6f8399;
}

.dlp-fact {
  display: flex;
  flex-direction: column;
  gap: calc(3px * var(--dlp-scale));
  min-width: 0;
  margin: 0;
}

.dlp-fact-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 7px;
}

.dlp-fact-sub {
  color: #93a7bc;
}

.dlp-fact > .dlp-shimmer {
  align-self: stretch;
}

.dlp-chip {
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  border-radius: 3px;
  font-size: calc(10.5px * var(--dlp-scale, 1));
  font-weight: 700;
  line-height: 1.7;
  white-space: nowrap;
}

.dlp-deck-verified { background: rgba(89, 191, 64, 0.16); color: #84d96d; }
.dlp-deck-playable { background: rgba(240, 180, 41, 0.16); color: #f0c45a; }
.dlp-deck-unsupported { background: rgba(255, 255, 255, 0.08); color: #aab4bf; }
.dlp-proton-platinum { background: rgba(220, 238, 255, 0.13); color: #dceeff; }
.dlp-proton-gold { background: rgba(243, 215, 107, 0.14); color: #f3d76b; }
.dlp-proton-silver { background: rgba(207, 214, 221, 0.12); color: #cfd6dd; }
.dlp-proton-bronze { background: rgba(214, 141, 70, 0.16); color: #e3a46a; }
.dlp-proton-borked { background: rgba(217, 76, 76, 0.16); color: #f08a7c; }
.dlp-proton-native { background: rgba(89, 191, 64, 0.16); color: #84d96d; }

.dlp-review-period {
  color: #8f9ead;
}

.dlp-description-loading {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* Save vertical space when a wide fixed inspector leaves little room below the trailer. */
.dlp-wide .dlp-body { padding-block: 10px; gap: 8px; }
.dlp-wide .dlp-body-top { gap: 7px; }
.dlp-wide .dlp-facts { row-gap: 6px; }
.dlp-compact .dlp-body { padding-block: 8px; gap: 6px; }
.dlp-compact .dlp-body-top { gap: 5px; }
.dlp-compact .dlp-facts { row-gap: 4px; }
.dlp-compact .dlp-facts:not(:last-child) { padding-bottom: 7px; }

.dlp-offline {
  flex-shrink: 0;
  font-size: calc(11px * var(--dlp-scale, 1));
  color: #aebdce;
}

.dlp-review-text {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
  font-weight: 700;
}

.dlp-review-text > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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

.dlp-metacritic {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 3px;
  font-size: calc(10.5px * var(--dlp-scale, 1));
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
  white-space: normal;
}

.dlp-genre-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.dlp-genre-tag {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 1px 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.06);
  color: #a8b6c4;
  font-size: calc(10.5px * var(--dlp-scale, 1));
  line-height: 1.35;
}

.dlp-details-viewport {
  flex: 1 1 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  overflow-anchor: none;
  touch-action: pan-y;
  scrollbar-width: none;
}

.dlp-details-viewport::-webkit-scrollbar { display: none; }

.dlp-details-mask-top {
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

.dlp-details-mask-mid {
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

.dlp-details-mask-bottom {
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

.dlp-description {
  margin: 0;
  display: block;
  overflow: visible;
  font-size: calc(13px * var(--dlp-scale, 1));
  line-height: 1.54;
  color: #d2dce6;
  padding-bottom: 4px;
}

.dlp-hints-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-size: calc(11px * var(--dlp-scale, 1));
  color: #8f9ead;
}

.dlp-hint-item {
  padding: 3px 4px;
  margin: -3px -4px;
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
  font-size: calc(9.5px * var(--dlp-scale, 1));
  font-weight: 800;
  line-height: 1.25;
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
  animation: dlp-fade-in 140ms ease forwards;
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
  padding: 5px 6px;
  margin: 0 -6px;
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

.dlp-trailer-badge svg {
  width: auto;
  height: 1.1em;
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

.dlp-reduce-motion.dlp-footer-bar-hints,
.dlp-reduce-motion .dlp-prompt-pill,
.dlp-reduce-motion.dlp-card,
.dlp-reduce-motion .dlp-shimmer {
  animation: none;
  transform: none;
  opacity: 1;
}

.dlp-reduce-motion * {
  transition: none;
}

@keyframes dlp-shimmer-anim {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}
`;
