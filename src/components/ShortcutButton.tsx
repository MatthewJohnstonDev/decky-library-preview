import React from "react";

interface ShortcutButtonProps {
  action: "preview" | "close" | "mute" | "cycle" | "open";
  shortcut: string;
  children: React.ReactNode;
  variant: "footer" | "card" | "prompt";
}

export function ShortcutKey({ shortcut, footer = false }: { shortcut: string; footer?: boolean }) {
  if (/^F\d+$/.test(shortcut) || shortcut === "Enter") {
    return <kbd className="dlp-keycap">{shortcut}</kbd>;
  }
  return <span className={footer ? "dlp-footer-bar-key" : "dlp-badge-key"}>{shortcut}</span>;
}

// The controller handles clicks at the portal root. Keep focus on Steam's game card.
export function ShortcutButton({ action, shortcut, children, variant }: ShortcutButtonProps) {
  const style = variant === "footer" ? "dlp-footer-bar-item"
    : variant === "prompt" ? "dlp-prompt-pill" : "dlp-hint-item";
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`dlp-action ${style}`}
      data-dlp-action={action}
      onMouseDown={event => event.preventDefault()}
    >
      <ShortcutKey shortcut={shortcut} footer={variant === "footer"} />
      <span>{children}</span>
    </button>
  );
}
