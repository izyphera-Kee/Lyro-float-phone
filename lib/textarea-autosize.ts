// Coalesce IME input events into one layout measurement per animation frame.
const pending = new WeakMap<HTMLTextAreaElement, number>();
const measured = new WeakMap<HTMLTextAreaElement, { value: string; width: number; height: string; maxHeight: number }>();
export function scheduleTextareaResize(el: HTMLTextAreaElement, maxHeight: number) {
    const previous = pending.get(el);
    if (previous !== undefined) cancelAnimationFrame(previous);
    pending.set(el, requestAnimationFrame(() => {
        pending.delete(el);
        if (!el.isConnected) return;
        const height = el.style.height;
        const width = el.clientWidth;
        const previous = measured.get(el);
        // Appending within an existing line (or scrolling at the height cap)
        // does not require collapsing the field and relaying out the page.
        if (previous && previous.width === width && previous.height === height
            && previous.maxHeight === maxHeight && el.value.startsWith(previous.value)
            && (height === `${maxHeight}px` || el.scrollHeight <= el.clientHeight)) {
            measured.set(el, { value: el.value, width, height, maxHeight });
            return;
        }
        el.style.height = "auto";
        const next = `${Math.min(el.scrollHeight, maxHeight)}px`;
        el.style.height = next === height ? height : next;
        measured.set(el, { value: el.value, width, height: el.style.height, maxHeight });
    }));
}
