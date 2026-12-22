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
  background: linear-gradient(160deg, #202831 0%, #18202b 49%, #131a24 94%);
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

/* The artwork's colour, strongest behind the player and gone before the description. */
.dlp-tint {
  position: absolute;
  inset: 0;
  z-index: -1;
  background-color: #193044;
  -webkit-mask-image: radial-gradient(ellipse 110% 57% at 20% 21%, rgba(0, 0, 0, 0.73), transparent 91%);
  mask-image: radial-gradient(ellipse 110% 57% at 20% 21%, rgba(0, 0, 0, 0.73), transparent 91%);
  transition: background-color 350ms ease;
}

.dlp-media-stage {
  width: 100%;
  background: #0b0e14;
  display: flex;
  justify-content: center;
  flex: 0 0 auto;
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
  top: calc(12px * var(--dlp-scale, 1));
  right: calc(12px * var(--dlp-scale, 1));
  box-sizing: border-box;
  min-width: calc(31px * var(--dlp-scale, 1));
  height: calc(31px * var(--dlp-scale, 1));
  padding: 0 calc(8px * var(--dlp-scale, 1));
  border-radius: 999px;
  background: rgba(12, 19, 30, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.15);
  color: #fff;
  font-size: calc(12px * var(--dlp-scale, 1));
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: opacity 320ms ease;
}

.dlp-trailer-badge.dlp-trailer-badge-faded:not(:hover) {
  opacity: 0;
}

.dlp-trailer-status {
  color: #dce6f2;
  pointer-events: none;
}

.dlp-trailer-notice {
  position: absolute;
  left: calc(12px * var(--dlp-scale, 1));
  bottom: calc(10px * var(--dlp-scale, 1));
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(12, 19, 30, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #dce6f2;
  font-size: calc(11.5px * var(--dlp-scale, 1));
  font-weight: 600;
  pointer-events: none;
}

.dlp-details {
  flex: 1 1 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  overflow-anchor: none;
  touch-action: pan-y;
  scrollbar-width: none;
}

.dlp-details::-webkit-scrollbar,
.dlp-description-viewport::-webkit-scrollbar { display: none; }

.dlp-scrollable-manual {
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.28) transparent;
}

.dlp-scrollable-manual::-webkit-scrollbar {
  display: block;
  width: 4px;
}

.dlp-scrollable-manual::-webkit-scrollbar-track {
  background: transparent;
}

.dlp-scrollable-manual::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.28);
  border-radius: 999px;
}

/* The panel measures these parts, so space them with padding instead of margins or gaps. */
.dlp-body {
  --dlp-gap: calc(14px * var(--dlp-scale));
  box-sizing: border-box;
  min-height: 100%;
  overflow-wrap: anywhere;
  padding: 0 min(6%, calc(22px * var(--dlp-scale)));
  display: flex;
  flex-direction: column;
}

.dlp-header, .dlp-footer { flex: none; }

.dlp-header {
  display: flex;
  flex-direction: column;
  gap: var(--dlp-gap);
  padding-top: calc(var(--dlp-gap) * 1.3);
}

.dlp-footer {
  padding-bottom: calc(var(--dlp-gap) * 1.1);
}

.dlp-hints {
  flex: none;
  display: flow-root;
  padding: 0 min(6%, calc(22px * var(--dlp-scale))) calc(14px * var(--dlp-scale, 1) * 1.1);
}

.dlp-description-viewport { flex: none; }

.dlp-details-pinned { overflow: hidden; }
.dlp-details-pinned .dlp-body { height: 100%; }
.dlp-details-pinned .dlp-description-viewport {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  overflow-anchor: none;
  touch-action: pan-y;
  scrollbar-width: none;
}

.dlp-icon {
  display: block;
  flex: none;
  width: 1.4em;
  height: 1.4em;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.dlp-icon-solid {
  display: block;
  flex: none;
}

.dlp-header-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.dlp-title {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
  text-wrap: balance;
  font-size: calc(28px * var(--dlp-scale, 1));
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.15;
  color: #fff;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dlp-match-cue {
  margin-top: calc(var(--dlp-gap) * -0.7);
  font-size: calc(12.5px * var(--dlp-scale, 1));
  line-height: 1.3;
  color: #9ab0c5;
}

.dlp-genre-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0 8px;
  margin-top: calc(var(--dlp-gap) * -0.6);
  font-size: calc(14px * var(--dlp-scale, 1));
  line-height: 1.35;
  color: #bbc5d1;
}

.dlp-genre + .dlp-genre::before {
  content: "·";
  margin-right: 8px;
  color: #8e9bad;
  font-weight: 700;
}

.dlp-shortcut-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: calc(15px * var(--dlp-scale, 1));
  line-height: 1.3;
  color: #c2cdd9;
}

.dlp-compat {
  display: flex;
  flex-wrap: wrap;
  gap: calc(8px * var(--dlp-scale));
}

.dlp-compat-loading {
  align-items: center;
  min-height: calc(29px * var(--dlp-scale, 1));
}

.dlp-chip-shimmer {
  width: 36%;
  height: calc(24px * var(--dlp-scale, 1));
  border-radius: 5px;
}

.dlp-scores-loading {
  min-height: calc(38px * var(--dlp-scale, 1));
}

.dlp-score-shimmer {
  width: calc(64px * var(--dlp-scale, 1));
  height: calc(26px * var(--dlp-scale, 1));
  flex: none;
}

.dlp-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: calc(5px * var(--dlp-scale)) calc(9px * var(--dlp-scale));
  border-radius: 5px;
  font-size: calc(13px * var(--dlp-scale, 1));
  font-weight: 600;
  line-height: 1.45;
  white-space: nowrap;
}

.dlp-chip .dlp-icon-solid { font-size: 1.3em; }

.dlp-deck-verified { background: rgba(145, 223, 94, 0.11); color: #afe580; }
.dlp-deck-playable { background: rgba(242, 182, 66, 0.11); color: #f5cd79; }
.dlp-deck-unsupported { background: rgba(194, 207, 221, 0.1); color: #d1d8e0; }
.dlp-proton-platinum { background: rgba(216, 232, 250, 0.1); color: #d8e8fa; }
.dlp-proton-gold { background: rgba(246, 213, 121, 0.1); color: #f6d579; }
.dlp-proton-silver { background: rgba(207, 214, 221, 0.1); color: #cfd6dd; }
.dlp-proton-bronze { background: rgba(214, 141, 70, 0.14); color: #e9b07c; }
.dlp-proton-borked { background: rgba(217, 76, 76, 0.16); color: #f59a8e; }
.dlp-proton-native { background: rgba(164, 223, 181, 0.1); color: #a4dfb5; }

.dlp-scores {
  display: flex;
  align-items: center;
  gap: calc(10px * var(--dlp-scale));
}

.dlp-review-score {
  display: inline-flex;
  align-items: center;
  flex: none;
  white-space: nowrap;
  gap: 7px;
  font-size: calc(22px * var(--dlp-scale, 1));
  font-weight: 700;
  letter-spacing: -0.03em;
  line-height: 1.2;
}

.dlp-review-score .dlp-icon-solid { font-size: 0.85em; }

.dlp-review-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  font-size: calc(12.5px * var(--dlp-scale, 1));
  line-height: 1.3;
  color: #b4c0cf;
}

.dlp-review-text strong {
  font-size: calc(14px * var(--dlp-scale, 1));
  font-weight: 600;
}

.dlp-description {
  margin: 0;
  padding: calc(var(--dlp-gap) * 1.1) 0 4px;
  font-size: calc(16px * var(--dlp-scale, 1));
  line-height: 1.5;
  color: #d9e1ea;
}

.dlp-status-notice {
  color: #b4c3d3;
  font-size: calc(14.5px * var(--dlp-scale, 1));
}

/* The line above the description stays put while the text scrolls under it. */
.dlp-header-ruled::after {
  content: "";
  height: 1px;
  background: rgba(255, 255, 255, 0.13);
}

.dlp-description-loading {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dlp-times {
  display: flex;
  align-items: center;
  gap: 9px;
  padding-top: var(--dlp-gap);
  font-size: calc(15px * var(--dlp-scale, 1));
  line-height: 1.3;
  color: #b9c9d7;
}

.dlp-times > .dlp-icon { width: 1.2em; height: 1.2em; }
.dlp-time b { font-size: 1.13em; font-weight: 650; color: #f0f5fb; }
.dlp-times:not(.dlp-times-columns) .dlp-time span { text-transform: lowercase; }

.dlp-times-columns { align-items: flex-start; }
.dlp-times-columns > .dlp-icon { margin-top: 0.12em; }
.dlp-times-columns .dlp-time { flex: 1 1 auto; }
.dlp-times-columns .dlp-time span {
  display: block;
  font-size: calc(13px * var(--dlp-scale, 1));
}

/* Better narrow-width arrangement without shrinking typography unnecessarily. */
.dlp-narrow .dlp-header { gap: 11px; }
.dlp-narrow .dlp-title { font-size: 23px; }
.dlp-narrow .dlp-scores {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 5px 8px;
}
.dlp-narrow .dlp-review-score { font-size: 21px; }
.dlp-narrow .dlp-review-text {
  grid-row: 2;
  grid-column: 1 / -1;
  overflow-wrap: normal;
}
.dlp-narrow .dlp-metacritic {
  grid-row: 1;
  grid-column: 2;
}
.dlp-narrow .dlp-chip { padding: 4px 7px; font-size: 12px; }
.dlp-narrow .dlp-times { gap: 8px; }
.dlp-narrow .dlp-times-columns .dlp-time span { font-size: 12px; }
.dlp-narrow .dlp-hints-bar { font-size: 12px; color: #bac9d9; }
.dlp-narrow .dlp-keycap { font-size: 11px; }
.dlp-wide .dlp-body { --dlp-gap: 10px; }
.dlp-wide .dlp-title { font-size: calc(24px * var(--dlp-scale, 1)); }
.dlp-compact .dlp-body { --dlp-gap: 8px; }
.dlp-compact .dlp-title { font-size: calc(21px * var(--dlp-scale, 1)); }
.dlp-wide .dlp-description, .dlp-compact .dlp-description { font-size: calc(15px * var(--dlp-scale, 1)); }

.dlp-offline {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.09);
  font-size: calc(12px * var(--dlp-scale, 1));
  color: #c2cdd9;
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
  color: #b4c0cf;
}

.dlp-metacritic {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 5px;
  margin-left: auto;
  padding: 4px 7px;
  border-radius: 5px;
  font-size: calc(17px * var(--dlp-scale, 1));
  font-weight: 700;
  line-height: 1.25;
  background: rgba(145, 223, 96, 0.11);
  color: #a6e87c;
}

.dlp-metacritic-mark {
  box-sizing: border-box;
  width: 1.5em;
  height: 1.5em;
  border: 1.5px solid currentColor;
  border-radius: 50%;
  transform: rotate(-18deg);
  font: 900 0.68em/1.15 Arial, sans-serif;
  text-align: center;
}

.dlp-metacritic-mid {
  background: rgba(255, 204, 51, 0.16);
  color: #ffd966;
}

.dlp-metacritic-low {
  background: rgba(255, 77, 77, 0.16);
  color: #ff8585;
}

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

.dlp-hints-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-size: calc(11.5px * var(--dlp-scale, 1));
  color: #aebdce;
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
  height: 1.25em;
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
