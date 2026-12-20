// Resize after IME commits, with at most one layout measurement per frame.
const pending = new WeakMap<HTMLTextAreaElement, number>();
const measured = new WeakMap<HTMLTextAreaElement, { value: string; width: number; height: string; maxHeight: number }>();
const composition = new WeakMap<HTMLTextAreaElement, { active: boolean; maxHeight: number }>();

function observeComposition(el: HTMLTextAreaElement, maxHeight: number) {
    const existing = composition.get(el);
    if (existing) { existing.maxHeight = maxHeight; return existing; }
    const state = { active: false, maxHeight };
    composition.set(el, state);
    const start = () => {
        state.active = true;
        const frame = pending.get(el);
        if (frame !== undefined) cancelAnimationFrame(frame);
        pending.delete(el);
    };
    const finish = () => {
        state.active = false;
        scheduleTextareaResize(el, state.maxHeight);
    };
    // Bound to the element, so detached composers and their listeners can be collected.
    el.addEventListener("compositionstart", start);
    el.addEventListener("compositionend", finish);
    el.addEventListener("input", event => {
        if ((event as InputEvent).isComposing) start();
    });
    el.addEventListener("blur", () => { if (state.active) finish(); });
    return state;
}

export function scheduleTextareaResize(el: HTMLTextAreaElement, maxHeight: number) {
    // Once a draft is several screens wide, its visible height is capped by
    // the composer CSS. Stop recalculating the intrinsic size of the whole
    // paragraph while the keyboard is editing a word. Restore on delete/send.
    if (typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)
        && el.matches(".chat-input-textarea, .story-composer textarea")) {
        if (el.spellcheck) el.spellcheck = false;
        const sizing = el.style.getPropertyValue("field-sizing");
        const long = el.textLength >= (sizing === "fixed" ? 120 : 180);
        if (long) {
            const frame = pending.get(el);
            if (frame !== undefined) cancelAnimationFrame(frame);
            pending.delete(el);
            measured.delete(el);
            if (sizing !== "fixed") el.style.setProperty("field-sizing", "fixed");
            const height = maxHeight + "px";
            if (el.style.height !== height) el.style.height = height;
            return;
        }
        if (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content")) {
            if (sizing !== "content") el.style.setProperty("field-sizing", "content");
            if (el.style.height && el.style.height !== "auto") el.style.height = "auto";
            return;
        }
    }
    const state = observeComposition(el, maxHeight);
    const previousFrame = pending.get(el);
    if (previousFrame !== undefined) cancelAnimationFrame(previousFrame);
    pending.delete(el);
    // Changing height while a Chinese/Japanese IME replaces its preedit text
    // forces layout on every candidate update. Keep native composition untouched.
    if (state.active) return;
    pending.set(el, requestAnimationFrame(() => {
        pending.delete(el);
        if (!el.isConnected || state.active) return;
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
