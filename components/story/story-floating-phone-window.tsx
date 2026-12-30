"use client";

import { AppBoundary } from "@/components/app-boundary";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { AppWindow, ChevronsDownUp, GripHorizontal, House, Maximize2, Minus, Rows2, Settings2, X } from "lucide-react";
import { adjustPhoneLayout, normalizePhoneLayout, phoneFrame, phoneRanges, type PhoneLayout } from "@/lib/floating-phone-geometry";
import { loadPhoneLayout, savePhoneLayout } from "@/lib/floating-phone-settings";
import { useOverlayViewport } from "@/components/use-overlay-viewport";

export type PhoneModule = {
    id: string;
    label: string;
    icon: ReactNode;
    render?: (onClose: () => void, visible: boolean) => ReactNode;
};

type WindowProps = {
    children: (visible: boolean) => ReactNode;
    modules: PhoneModule[];
    independent: boolean;
    minimized: boolean;
    onMinimize: () => void;
    onClose: () => void;
};

const labels = { width: "宽度", height: "高度", share: "分屏", opacity: "不透明度" };
const arrows: Record<string, [number, number]> = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] };

export function StoryFloatingPhoneWindow({ children, modules, independent, minimized, onMinimize, onClose }: WindowProps) {
    const overlay = useRef<HTMLDivElement>(null);
    const host = useRef<HTMLDivElement>(null);
    const viewport = useOverlayViewport(overlay, !minimized, true);
    const [bounds, setBounds] = useState({ width: 0, height: 0 });
    const [layout, setLayout] = useState(loadPhoneLayout);
    const [sizes, setSizes] = useState(false);
    const [home, setHome] = useState(false);
    const [selected, setSelected] = useState("chat");
    const active = modules.find(item => item.id === selected);
    const desktop = home || !active;
    const visible = !desktop && !minimized;
    const chat = useMemo(() => selected === "chat" ? children(visible) : null, [children, selected, visible]);
    const closeModule = useCallback(() => { setSelected(""); setHome(true); }, []);
    const drag = useRef<{ id: number; start: PhoneLayout; left: number; top: number; sx: number; sy: number } | null>(null);
    const split = layout.split && bounds.height >= 390;
    const { width, height, x, y, scale } = phoneFrame(bounds, { ...layout, split });

    useLayoutEffect(() => {
        const node = host.current;
        if (!node || minimized) return;
        const measure = () => {
            const width = node.clientWidth, height = node.clientHeight;
            setBounds(old => old.width === width && old.height === height ? old : { width, height });
        };
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
        observer?.observe(node);
        window.addEventListener("resize", measure);
        measure();
        return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
    }, [minimized, viewport]);

    // The overlay measures the full shell. Only the reader and composer give up
    // space, so resizing the divider cannot feed back into its own measurement.
    useLayoutEffect(() => {
        const shell = overlay.current?.parentElement;
        if (!shell || !split || minimized) return;
        shell.style.setProperty("--story-phone-reserve", `${shell.clientHeight - y - Number(viewport?.top ?? 0)}px`);
        return () => { shell.style.removeProperty("--story-phone-reserve"); };
    }, [split, minimized, y, viewport]);

    const pending = useRef<PhoneLayout | null>(null);
    useEffect(() => {
        if (!pending.current) return;
        const timer = window.setTimeout(flush, 200);
        return () => window.clearTimeout(timer);
    }, [layout]);
    useEffect(() => {
        window.addEventListener("pagehide", flush);
        return () => { window.removeEventListener("pagehide", flush); flush(); };
    }, []);
    function flush() {
        if (pending.current) savePhoneLayout(pending.current);
        pending.current = null;
    }
    function update(next: PhoneLayout) {
        pending.current = next;
        setLayout(next);
    }
    function start(event: PointerEvent<HTMLButtonElement>) {
        if (!event.isPrimary || event.button !== 0 || !host.current) return;
        event.preventDefault();
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { return; }
        const rect = host.current.getBoundingClientRect();
        drag.current = { id: event.pointerId, start: { ...layout, split }, left: event.clientX, top: event.clientY,
            sx: bounds.width / (rect.width || 1), sy: bounds.height / (rect.height || 1) };
    }
    function end(event: PointerEvent<HTMLButtonElement>) {
        if (drag.current?.id !== event.pointerId) return;
        drag.current = null;
        flush();
    }
    function handle(resize: boolean) {
        const title = resize ? "拖动缩放小手机" : split ? "拖动调整分屏" : "移动小手机窗口";
        return <button type="button" className={resize ? "story-phone-resize" : "story-phone-move"} aria-label={title} title={title}
            onPointerDown={start} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
            onPointerMove={event => {
                const d = drag.current;
                if (!d || d.id !== event.pointerId) return;
                update(adjustPhoneLayout(bounds, d.start, (event.clientX - d.left) * d.sx, (event.clientY - d.top) * d.sy, resize));
            }}
            onKeyDown={event => {
                const delta = arrows[event.key];
                if (!delta) return;
                event.preventDefault();
                update(adjustPhoneLayout(bounds, { ...layout, split }, ...delta, resize));
            }}>
            {resize ? <Maximize2 size={13} /> : split ? <ChevronsDownUp size={17} /> : <GripHorizontal size={18} />}
            {!resize && width > 260 && <span>{desktop ? "桌面" : active?.label}</span>}
        </button>;
    }
    const fields: (keyof typeof labels)[] = split ? ["share", "opacity"] : ["width", "height", "opacity"];
    return <div className="story-mini-phone-overlay" ref={overlay} style={viewport} hidden={minimized}>
        <div ref={host} className="story-phone-window-space">
            <section className="story-phone-window-frame" aria-label="剧情悬浮小手机" data-split={split}
                style={{ left: x, top: y, width, height, opacity: layout.opacity, visibility: bounds.width ? "visible" : "hidden" }}
                onClick={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()} onTouchMove={e => e.stopPropagation()}
                onTouchEnd={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()} onMouseMove={e => e.stopPropagation()} onMouseUp={e => e.stopPropagation()}>
                <div className="story-phone-window-toolbar" role="toolbar" aria-label="小手机窗口控制">
                    {handle(false)}
                    <button type="button" aria-label="小窗桌面" aria-pressed={desktop} onClick={() => { setSizes(false); setHome(!desktop); }}><House size={16} /></button>
                    <button type="button" aria-label={split ? "改为浮窗" : "上下分屏"} disabled={bounds.height < 390}
                        onClick={() => { setSizes(false); update({ ...layout, split: !split }); }}>{split ? <AppWindow size={16}/> : <Rows2 size={16}/>}</button>
                    <button type="button" aria-label="调节小窗大小" aria-expanded={sizes} onClick={() => setSizes(!sizes)}><Settings2 size={16} /></button>
                    <button type="button" aria-label="收起小手机" onClick={onMinimize}><Minus size={16} /></button>
                    <button type="button" aria-label="关闭悬浮小手机" onClick={onClose}><X size={16} /></button>
                </div>
                {sizes && <div className="story-phone-sizes">
                    {fields.map(key => <label key={key}>{labels[key]}
                        <input type="range" min={Math.round(phoneRanges[key][0] * 100)} max={Math.round(phoneRanges[key][1] * 100)}
                            value={Math.round(layout[key] * 100)} aria-label={labels[key]}
                            onChange={e => update({ ...layout, [key]: Number(e.target.value) / 100 })}/>
                        <output>{Math.round(layout[key] * 100)}%</output>
                    </label>)}
                    <button type="button" onClick={() => update(normalizePhoneLayout())}>恢复默认</button>
                    <button type="button" onClick={() => setSizes(false)}>完成</button>
                </div>}
                <div className="story-phone-window-content" style={{ width: `${100 / scale}%`, height: `calc((100% - 38px) / ${scale})`, transform: `scale(${scale})` }}>
                    <div className="story-phone-surface" hidden={desktop}>
                        <AppBoundary embedded key={selected} onHome={closeModule}>
                            {selected === "chat" ? chat : <PhoneModuleView module={active} visible={visible} onHome={closeModule} />}
                        </AppBoundary>
                    </div>
                    {desktop && <div className="story-phone-desktop" aria-label="小窗应用">
                        {independent && <p>独立剧情的聊天和动态仅留在本分线。其他应用使用原有存档。</p>}
                        {modules.map(item => <button key={item.id} type="button" onClick={() => { setSelected(item.id); setHome(false); }}>
                            {item.icon}<span>{item.label}</span>
                        </button>)}
                    </div>}
                </div>
                {!split && handle(true)}
            </section>
        </div>
    </div>;
}

const PhoneModuleView = memo(function PhoneModuleView({ module, visible, onHome }: {
    module?: PhoneModule; visible: boolean; onHome: () => void;
}) {
    return module?.render?.(onHome, visible) ?? null;
});
