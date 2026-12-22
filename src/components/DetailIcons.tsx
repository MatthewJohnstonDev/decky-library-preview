import React from "react";

const DECK_MARKS = {
  verified: "m6.8 12.4 3.3 3.4 7.2-7.5",
  playable: "M12 6v7m0 4v.05",
  unsupported: "M7 17 17 7",
};

export function DeckIcon({ tone }: { tone: keyof typeof DECK_MARKS }) {
  return (
    <svg className="dlp-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="currentColor" stroke="none" />
      <path d={DECK_MARKS[tone]} stroke="#18202b" strokeWidth="2.8" />
    </svg>
  );
}

export function ProtonIcon() {
  return (
    <svg className="dlp-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m12 1.75 9 5.1v10.3L12 22.25l-9-5.1V6.85z" strokeWidth="1.8" />
      <path d="M9.3 17V7.3h3.6a3.1 3.1 0 1 1 0 6.2H9.3" strokeWidth="2.1" />
    </svg>
  );
}

export function ClockIcon() {
  return (
    <svg className="dlp-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9.4" />
      <path d="M12 6.5v6l4 2" />
    </svg>
  );
}

export function ShortcutIcon() {
  return (
    <svg className="dlp-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="m8 16 8-8m-6 0h6v6" />
    </svg>
  );
}

export function MixedReviewIcon({ className }: { className?: string }) {
  return (
    <svg className={className ? `dlp-icon ${className}` : "dlp-icon"} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M8 12h8" strokeWidth="2.4" />
    </svg>
  );
}
