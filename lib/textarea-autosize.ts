// Coalesce IME input events into one layout measurement per animation frame.
const pending = new WeakMap<HTMLTextAreaElement, number>();
export function scheduleTextareaResize(el: HTMLTextAreaElement, maxHeight: number) {
    const previous = pending.get(el);
    if (previous !== undefined) cancelAnimationFrame(previous);
    pending.set(el, requestAnimationFrame(() => {
        pending.delete(el);
        if (!el.isConnected) return;
        const height = el.style.height;
        el.style.height = "auto";
        const next = `${Math.min(el.scrollHeight, maxHeight)}px`;
        el.style.height = next === height ? height : next;
    }));
}
