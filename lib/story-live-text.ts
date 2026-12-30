import { stripStoryIllustrationBlock } from "./story-illustration";

// Each StoryApp owns this transient buffer. Only the active streaming row
// subscribes to it, so tokens never invalidate the rest of the reader.
export function createStoryLiveText() {
  const drafts = new Map<string, string>();
  const visible = new Map<string, string>();
  const frames = new Map<string, number>();
  const listeners = new Set<() => void>();
  function notify() { listeners.forEach(listener => listener()); }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    read(id: string) { return visible.get(id) ?? ""; },
    append(id: string, delta: string) {
      drafts.set(id, (drafts.get(id) ?? "") + delta);
      if (frames.has(id)) return;
      frames.set(id, window.requestAnimationFrame(() => {
        frames.delete(id);
        const text = stripStoryIllustrationBlock(drafts.get(id) ?? "");
        if (text === visible.get(id)) return;
        visible.set(id, text);
        notify();
      }));
    },
    clear(id: string) {
      const frame = frames.get(id);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frames.delete(id);
      drafts.delete(id);
      if (visible.delete(id)) notify();
    },
    dispose() {
      frames.forEach(frame => window.cancelAnimationFrame(frame));
      frames.clear();
      drafts.clear();
      visible.clear();
    },
  };
}
