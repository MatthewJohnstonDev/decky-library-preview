/** Run every cleanup step, even when Steam has already destroyed the window. */
export function runAll(cleanups: Array<() => void>): void {
  for (const cleanup of cleanups.splice(0)) {
    try {
      cleanup();
    } catch {
      // Ignore a window that Steam has already destroyed
    }
  }
}

/** Add an event listener and return the step that removes it. Steam's own events have no DOM type. */
export function listen<E extends Event = Event>(
  target: EventTarget,
  type: string,
  handler: (evt: E) => void,
  options: AddEventListenerOptions = {}
): () => void {
  target.addEventListener(type, handler as EventListener, options);
  return () => target.removeEventListener(type, handler as EventListener, options);
}
