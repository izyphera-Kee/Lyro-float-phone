export type FloatingPhoneBounds = { width: number; height: number };
export type FloatingPhonePosition = { x: number; y: number };

export function floatingPhoneGeometry(bounds: FloatingPhoneBounds, scale = 1, compact = false, position?: FloatingPhonePosition | null) {
    const zoom = Math.max(0.8, Math.min(1, Number.isFinite(scale) ? scale : 1));
    const maxWidth = Math.min(compact ? 286 : 390, Math.max(0, bounds.width));
    const maxHeight = Math.min(compact ? 520 : 720, Math.max(0, bounds.height - 8));
    const width = Math.min(maxWidth, Math.max(compact ? 240 : 280, maxWidth * zoom));
    const height = Math.min(maxHeight, Math.max(compact ? 360 : 420, maxHeight * zoom));
    const maxX = Math.max(0, bounds.width - width);
    const maxY = Math.max(0, bounds.height - height);
    return { width, height, scale: zoom,
        x: Math.max(0, Math.min(maxX, position?.x ?? maxX / 2)),
        y: Math.max(0, Math.min(maxY, position?.y ?? maxY / 2)) };
}

export type PhoneLayout = FloatingPhonePosition & {
    width: number; height: number; split: boolean; share: number; opacity: number;
};

export const phoneRanges = {
    width: [0.55, 1], height: [0.31, 1], share: [0.23, 0.72], opacity: [0.6, 1],
    x: [0, 1], y: [0, 1],
} as const;

export function normalizePhoneLayout(input: Partial<PhoneLayout> = {}): PhoneLayout {
    function field(key: keyof typeof phoneRanges, fallback: number) {
        const [min, max] = phoneRanges[key];
        const value = input[key];
        return Number.isFinite(value) ? Math.min(max, Math.max(min, value!)) : fallback;
    }
    return { x: field("x", 0.7), y: field("y", 0.3), width: field("width", 0.9),
        height: field("height", 0.65), share: field("share", 0.48), split: input.split === true,
        opacity: field("opacity", 1) };
}

// Persist fractions, never the temporary pixel bounds imposed by a keyboard or rotation.
export function phoneFrame({ width: w, height: h }: FloatingPhoneBounds, layout: PhoneLayout) {
    const width = layout.split ? w : Math.min(w, Math.max(196, w * layout.width));
    const height = layout.split
        ? Math.min(Math.max(0, h - Math.min(215, h * 0.48)), Math.max(Math.min(205, h * 0.45), h * layout.share))
        : Math.min(h, Math.max(222, h * layout.height));
    const x = layout.split ? 0 : (w - width) * layout.x;
    const y = layout.split ? h - height : (h - height) * layout.y;
    // Keep the controls on a full-sized surface. Only scale the embedded app.
    const scale = Math.max(0.55, Math.min(1, (width - 2) / 344, (height - 40) / 406));
    return { width, height, x, y, scale };
}

export function adjustPhoneLayout(bounds: FloatingPhoneBounds, start: PhoneLayout, dx: number, dy: number, resize: boolean) {
    const { width, height, x, y } = phoneFrame(bounds, start);
    const w = Math.max(1, bounds.width), h = Math.max(1, bounds.height);
    if (start.split) return normalizePhoneLayout({ ...start, share: (height - dy) / h });
    const change = resize
        ? { width: (width + dx) / w, height: (height + dy) / h }
        : { x: (x + dx) / Math.max(1, w - width), y: (y + dy) / Math.max(1, h - height) };
    const next = normalizePhoneLayout({ ...start, ...change });
    if (!resize) return next;
    // Pin the opposite corner until it reaches a screen edge.
    const size = phoneFrame(bounds, next);
    return normalizePhoneLayout({ ...next, x: x / Math.max(1, w - size.width), y: y / Math.max(1, h - size.height) });
}
