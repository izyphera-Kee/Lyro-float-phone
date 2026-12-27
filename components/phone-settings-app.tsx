"use client";

import { useState, useEffect, useLayoutEffect, useCallback, useRef, createContext, type CSSProperties, type ReactNode } from "react";
import { Activity, Check, ChevronRight, Clock, Database, FileText, Fingerprint, Globe, HardDrive, Image, Info, KeyRound, Laptop, Layers, LayoutGrid, Link2, Loader2, LogOut, MessagesSquare, MessageSquare, Mic, SlidersHorizontal, UserCircle, Wrench, X, CloudUpload } from "lucide-react";
import { ConfirmDialog } from "./ui/modal";
import { useAccount } from "@/lib/account-context";
import { isSelfHostedModeEnabled } from "@/lib/self-hosting";
import { changeAccountPassword } from "@/lib/account-client";
import { openPrivateRoutes } from "@/lib/isline-routes.mjs";
import { ApiSettings } from "./settings/api-settings";
import { VoiceSettings } from "./settings/voice-settings";
import { ImageGenerationSettings } from "./settings/image-generation-settings";
import { PresetManager } from "./settings/preset-manager";
import { WorldBookManager } from "./settings/worldbook-manager";
import { RegexManager } from "./settings/regex-manager";
import { FloatPerformance } from "./float-performance";
import { DataManagement } from "./settings/data-management";
import { UserIdentitySettings } from "./settings/user-identity";
import { AboutDeclaration } from "./settings/about-declaration";
import { BindingManager } from "./settings/binding-manager";
import { WeixinSettings } from "./settings/weixin-settings";
import { CloudServicesPage } from "./settings/cloud-services-setup";
import { ToolboxSettings } from "./settings/toolbox-settings";
import { ModerationCenter } from "./settings/moderation-center";
import { AgentComputerSettings } from "./settings/agent-computer-settings";
import { fetchIsAdmin } from "@/lib/moderation-client";
import { PageShell } from "./ui/page-shell";
import { CardGrid, FeaturedCard, type CardItem, type FeaturedCardItem } from "./ui/card-grid";
import { GlassIcon } from "./ui/glass-icon";
import { Toggle } from "./ui/form";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { loadKeepAlive, saveKeepAlive } from "@/lib/weixin-storage";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";

export const SettingsContext = createContext<{
    setSubpageTitle: (title: string | null) => void;
    setOverrideBack: (action: (() => void) | null) => void;
    setSubpageRightAction: (page: string, action: ReactNode | null) => void;
}>({ setSubpageTitle: () => { }, setOverrideBack: () => { }, setSubpageRightAction: () => { } });

type SettingsPageProps = {
    onClose: () => void;
    onNotice: (msg: string) => void;
};

type SubPage =
    | "main"
    | "api"
    | "voice"
    | "imageGeneration"
    | "presets"
    | "worldbook"
    | "regex"
    | "data"
    | "performance"
    | "binding"
    | "identity"
    | "cloud"
    | "weixin"
    | "toolbox"
    | "agentComputer"
    | "moderation"
    | "about";

const SETTINGS_MENU = [
    { id: "api", icon: HardDrive, label: "API 设置", desc: "大模型接口", iconColor: BINDING_ACCENTS.api , glass: "api" },
    { id: "voice", icon: Mic, label: "语音 API", desc: "语音合成", iconColor: BINDING_ACCENTS.voice , glass: "voice" },
    { id: "imageGeneration", icon: Image, label: "图像生成 API", desc: "模型、参考图与提示词", iconColor: CONTENT_APP_ACCENTS.moments , glass: "image-generation" },
    { id: "presets", icon: Fingerprint, label: "预设", desc: "角色预设", iconColor: BINDING_ACCENTS.preset , glass: "presets" },
    { id: "worldbook", icon: Globe, label: "世界书", desc: "世界观设定", iconColor: BINDING_ACCENTS.worldBook , glass: "worldbook" },
    { id: "regex", icon: Database, label: "正则规则", desc: "文本替换", iconColor: BINDING_ACCENTS.regex , glass: "regex" },
    { id: "performance", icon: Activity, label: "运行优化", desc: "本机占用与临时缓存", iconColor: BINDING_ACCENTS.api, glass: "data" },
    { id: "data", icon: Layers, label: "数据管理", desc: "导入导出", iconColor: BINDING_ACCENTS.api , glass: "data" },
    { id: "binding", icon: Link2, label: "配置绑定", desc: "管理全局默认、角色与应用的配置绑定关系", iconColor: BINDING_ACCENTS.identity , glass: "binding" },
    { id: "cloud", icon: CloudUpload, label: "云服务部署", desc: "备份 / 微信 / 推送一站配置", iconColor: BINDING_ACCENTS.api , glass: "" },
    { id: "weixin", icon: MessageSquare, label: "微信接入", desc: "iLink Bot", iconColor: CONTENT_APP_ACCENTS.chat , glass: "weixin" },
    { id: "toolbox", icon: Wrench, label: "聊天工具箱", desc: "外部工具调用", iconColor: BINDING_ACCENTS.voice , glass: "toolbox" },
    { id: "agentComputer", icon: Laptop, label: "角色电脑", desc: "云端小电脑（自部署）", iconColor: BINDING_ACCENTS.memory , glass: "agent-computer" },
    { id: "identity", icon: UserCircle, label: "用户身份", desc: "个人信息", iconColor: BINDING_ACCENTS.identity , glass: "identity" },
    { id: "about", icon: Info, label: "关于与声明", desc: "版本与协议", iconColor: BINDING_ACCENTS.memory , glass: "about" },
] as const;

const realtimeIconStyle = {
    "--icon-color": CONTENT_APP_ACCENTS.calendar,
} as CSSProperties;

const keepAliveIconStyle = {
    "--icon-color": CONTENT_APP_ACCENTS.chat,
} as CSSProperties;

const promptViewerIconStyle = {
    "--icon-color": BINDING_ACCENTS.preset,
} as CSSProperties;

const quickActionIconStyle = {
    "--icon-color": BINDING_ACCENTS.worldBook,
} as CSSProperties;

const accountIconStyle = {
    "--icon-color": BINDING_ACCENTS.identity,
} as CSSProperties;

const passwordIconStyle = {
    "--icon-color": BINDING_ACCENTS.api,
} as CSSProperties;

const logoutIconStyle = {
    "--icon-color": "var(--c-danger)",
} as CSSProperties;

// Volatile, opt-in measurements. Never inspect text, key codes, or conversation IDs.
let typingReport = "";
let stopTypingProbe: (() => void) | null = null;
const probeChange = "float-typing-probe-change";
function publishTypingReport(report: string) {
    typingReport = report;
    window.dispatchEvent(new Event(probeChange));
}

function armTypingProbe() {
    stopTypingProbe?.();
    let field: HTMLTextAreaElement | null = null;
    let frame = 0, started = 0, previous = 0, opening = 0, typing = 0, missed = 0;
    let events = 0, pending = -1, maxQueue = 0, viewportEvents = 0, longTasks = 0, longest = 0;
    let low = Infinity, high = 0, maxOffset = 0, clearance: number | null = null;
    let observer: PerformanceObserver | undefined;
    let before = 0, starts = 0, ends = 0, segments = 0, elapsed = 0;
    let chat = false, story = false, finished = false, peak = 0, peakAt = 0;
    let gotTasks = false, gotFrames = false;
    const inspectTasks = (entries: PerformanceEntry[]) => {
        for (const entry of entries) {
            if (entry.startTime < started) continue;
            longTasks++; longest = Math.max(longest, entry.duration);
        }
    };
    let framesObserver: PerformanceObserver | undefined;
    let maxRender = 0, maxScript = 0, maxLayout = 0, scriptLabel = "", scriptAt = 0;
    let editStart = -1, slowestEdit = 0, paired = 0, maxLength = 0;
    const countEdit = (event: Event) => {
        if (event.type === "beforeinput") {
            before++;
            editStart = event.defaultPrevented ? -1 : performance.now();
        }
        else if (event.type === "compositionstart") starts++;
        else if (event.type === "compositionend") ends++;
    };
    const blurred = () => { pause(); report(); };
    type FrameEntry = PerformanceEntry & {
        renderStart?: number;
        scripts?: Array<{ startTime?: number; duration: number; forcedStyleAndLayoutDuration?: number; sourceURL?: string; sourceCharPosition?: number; invoker?: string }>;
    };
    function inspectFrames(entries: PerformanceEntry[]) {
        for (const entry of entries as FrameEntry[]) {
            if (entry.startTime < started) continue;
            if (entry.renderStart) maxRender = Math.max(maxRender, entry.startTime + entry.duration - entry.renderStart);
            for (const script of entry.scripts ?? []) {
                maxLayout = Math.max(maxLayout, script.forcedStyleAndLayoutDuration ?? 0);
                if (script.duration <= maxScript) continue;
                maxScript = script.duration;
                scriptAt = elapsed + (script.startTime ?? entry.startTime) - started;
                // Only retain a static build identifier and offset, never a URL or arbitrary event name.
                const chunk = script.sourceURL?.match(/\/_next\/static\/chunks\/(?:[a-z0-9_-]+\/)*([a-f0-9-]{5,64})\.js(?:[?#]|$)/i)?.[1];
                const source = script.invoker ?? "";
                const category = /^Window\.fetch\.(then|catch)$/.test(source) ? "请求回调" : /setInterval|setTimeout/.test(source) ? "定时器" : /requestAnimationFrame/.test(source) ? "帧回调"
                    : /MessagePort/.test(source) ? "消息任务" : /:input|:beforeinput|:composition/.test(source) ? "输入" : "脚本";
                scriptLabel = category + (chunk ? " " + chunk + "@" + (script.sourceCharPosition ?? -1) : "");
            }
        }
    }
    const delays: number[] = [];
    const viewport = window.visualViewport;
    let timer = window.setTimeout(() => finish(), 120000);
    function sampleViewport() {
        if (!viewport) return;
        low = Math.min(low, viewport.height);
        high = Math.max(high, viewport.height);
        maxOffset = Math.max(maxOffset, viewport.offsetTop);
    }
    function viewportChanged() { viewportEvents++; sampleViewport(); }
    function input(event: Event) {
        if (event.target !== field) return;
        const now = performance.now();
        // Some browsers do much of their editor work before firing input.
        // Pair events in the same field only. Never inspect data or the value.
        if (editStart >= 0 && now - editStart < 1000) {
            slowestEdit = Math.max(slowestEdit, now - editStart);
            paired++;
        }
        editStart = -1;
        if (field) maxLength = Math.max(maxLength, field.textLength);
        const age = now - event.timeStamp;
        if (age >= 0 && age < 60000) maxQueue = Math.max(maxQueue, age);
        if (pending < 0) pending = now;
        events++;
    }
    function tick() {
        const now = performance.now();
        const gap = now - previous;
        if (previous - started < 1000) opening = Math.max(opening, gap);
        else { typing = Math.max(typing, gap); if (gap >= 50) missed++; }
        previous = now;
        if (pending >= 0) {
            const delay = now - pending;
            if (delay > peak) { peak = delay; peakAt = elapsed + now - started; }
            delays.push(delay); pending = -1;
        }
        if (!field?.isConnected) { blurred(); return; }
        if (clearance === null && viewport && now - started >= 1200) {
            const bar = field.closest(".chat-input-bar, .story-composer");
            if (bar) clearance = Math.round(viewport.height + viewport.offsetTop - bar.getBoundingClientRect().bottom);
        }
        frame = requestAnimationFrame(tick);
    }
    function focus(event: FocusEvent) {
        const target = event.target;
        if (field || !(target instanceof HTMLTextAreaElement) || !target.matches(".chat-input-textarea, .story-composer textarea")) return;
        field = target;
        started = previous = performance.now();
        sampleViewport();
        if (target.closest(".story-composer")) story = true; else chat = true;
        if (++segments === 1) {
            clearTimeout(timer);
            timer = window.setTimeout(finish, 300000);
        }
        try {
            if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
                observer = new PerformanceObserver(list => inspectTasks(list.getEntries()));
                observer.observe({ entryTypes: ["longtask"] });
            }
        } catch { observer?.disconnect(); observer = undefined; }
        viewport?.addEventListener("resize", viewportChanged);
        viewport?.addEventListener("scroll", viewportChanged);
        document.addEventListener("input", input, true);
        try {
            if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("long-animation-frame")) {
                framesObserver = new PerformanceObserver(list => inspectFrames(list.getEntries()));
                framesObserver.observe({ entryTypes: ["long-animation-frame"] });
            }
        } catch { framesObserver?.disconnect(); framesObserver = undefined; }
        for (const name of ["beforeinput", "compositionstart", "compositionend"]) field.addEventListener(name, countEdit);
        field.addEventListener("blur", blurred);
        gotTasks ||= Boolean(observer);
        gotFrames ||= Boolean(framesObserver);
        frame = requestAnimationFrame(tick);
        if (segments === 1) publishTypingReport("测量中，照常打字即可。可切换聊天或剧情，卡顿后回设置点「结束测量」。");
    }
    function finish() {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        document.removeEventListener("focusin", focus, true);
        document.removeEventListener("visibilitychange", visibility);
        window.removeEventListener("pagehide", finish);
        stopTypingProbe = null;
        pause();
        report();
    }
    function pause() {
        if (!field) return;
        cancelAnimationFrame(frame);
        elapsed += performance.now() - started;
        pending = editStart = -1;
        document.removeEventListener("input", input, true);
        for (const name of ["beforeinput", "compositionstart", "compositionend"]) field?.removeEventListener(name, countEdit);
        field?.removeEventListener("blur", blurred);
        if (framesObserver) {
            inspectFrames(framesObserver.takeRecords());
            framesObserver.disconnect();
        }
        viewport?.removeEventListener("resize", viewportChanged);
        viewport?.removeEventListener("scroll", viewportChanged);
        if (observer) {
            inspectTasks(observer.takeRecords());
            observer.disconnect();
        }
        observer = framesObserver = undefined;
        field = null;
    }
    function report() {
        if (!segments) { publishTypingReport("测量已结束，未检测到聊天或剧情输入框。"); return; }
        delays.sort((a,b) => a-b);
        const ms = (n: number) => Math.round(n) + "ms";
        const kind = chat && story ? "聊天及剧情" : story ? "剧情" : "聊天";
        const mode = document.getElementById("float-light-composer") ? "轻量" : "常规";
        const size = window.innerWidth + "×" + window.innerHeight;
        publishTypingReport([
            kind + " · " + mode + " · " + size + " · " + (elapsed/1000).toFixed(1) + "秒 · " + segments + "段" + (finished ? "" : "（暂停中）"),
            "编辑前 " + before + "，输入 " + events + "，选词开始/结束 " + starts + "/" + ends,
            "输入框峰值（含拼音） " + maxLength + " 字符，编辑前后事件间隔最长 " + (paired ? ms(slowestEdit) : "无样本"),
            "最长排队 " + ms(maxQueue),
            ...(gotFrames ? ["慢帧中渲染阶段最长 " + ms(maxRender) + "，强制布局最长 " + ms(maxLayout),
                maxScript ? "最慢" + scriptLabel + " · " + ms(maxScript) + "（累计第 " + (scriptAt/1000).toFixed(1) + " 秒开始）" : "慢帧中无可识别脚本"] : ["设备未提供慢帧来源"]),
            "输入到下一帧 P95 " + (delays.length ? ms(delays[Math.ceil(delays.length*.95)-1]) : "无样本"),
            "输入到下一帧最慢 " + (delays.length ? ms(peak) + "（累计第 " + (peakAt/1000).toFixed(1) + " 秒）" : "无样本"),
            "每段首秒最长帧间隔 " + ms(opening) + "，之后 " + ms(typing),
            "首秒后 ≥50ms 帧间隔 " + missed + " 次",
            "主线程长任务 " + (gotTasks ? longTasks + " 次，最长 " + ms(longest) : "设备未提供"),
            viewport ? "可视高度 " + Math.round(low) + "~" + Math.round(high) + "，偏移 " + Math.round(maxOffset) + "，变化 " + viewportEvents + " 次" : "无视口数据",
            "功能栏下方余量 " + (clearance === null ? "未采到" : clearance + "px"),
        ].join("\n"));
    }
    function visibility() { if (document.hidden) finish(); }
    stopTypingProbe = finish;
    document.addEventListener("focusin", focus, true);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", finish);
    publishTypingReport("两分钟内点开聊天或剧情输入框，最多测 5 分钟。失焦暂停，重新点入继续。卡顿后回这里点「结束测量」，无需发送消息。");
}

function TypingDiagnostics() {
    const [report, setReport] = useState(typingReport);
    const [light, setLight] = useState(() => typeof document !== "undefined" && !!document.getElementById("float-light-composer"));
    useEffect(() => {
        const refresh = () => setReport(typingReport);
        window.addEventListener(probeChange, refresh);
        return () => window.removeEventListener(probeChange, refresh);
    }, []);
    const toggleLight = () => {
        const old = document.getElementById("float-light-composer");
        if (old) old.remove();
        else {
            const style = document.createElement("style");
            style.id = "float-light-composer";
            style.textContent = [".chat-input-bar", ".story-composer"].map(bar =>
                ".phone-shell " + bar + ":focus-within, .phone-shell " + bar + ":focus-within::before, .phone-shell " + bar + ":focus-within::after { -webkit-backdrop-filter:none!important;backdrop-filter:none!important;box-shadow:none!important }" +
                ".phone-shell " + bar + ":focus-within { background:var(--c-page-body-bg,#fff)!important }" +
                ".phone-shell " + bar + ":focus-within :is(.chat-composer-entry,.chat-input-actions > button,.story-send-btn,.story-composer-plus,textarea) { -webkit-backdrop-filter:none!important;backdrop-filter:none!important;transition:none!important;box-shadow:none!important }" +
                ".phone-shell " + bar + ":focus-within textarea { font-family:system-ui,sans-serif!important;text-shadow:none!important;will-change:transform; }"
            ).join("\n");
            document.head.appendChild(style);
        }
        setLight(!old);
    };
    const action: CSSProperties = { minHeight: 40, borderRadius: 12, padding: "8px 14px", border: "1px solid currentColor", color: "inherit", background: "transparent", font: "inherit" };
    return <section style={{padding: 16, borderRadius: 18, background: "var(--c-card)", color: "var(--c-text)", fontSize: 14, lineHeight: 1.6}}>
        <strong>打字流畅度</strong>
        <div style={{margin: "6px 0 10px"}}>轻量模式在输入时用系统字体，减少输入栏特效。关闭或刷新后恢复。测量只在本机统计耗时、尺寸、字符数、事件次数和脚本位置，不读取文字，不上传。</div>
        <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
            <button type="button" style={action} aria-pressed={light} disabled={!!stopTypingProbe} onClick={toggleLight}>{light ? "关闭轻量模式" : "开启轻量模式"}</button>
            <button type="button" style={action} onClick={() => stopTypingProbe ? stopTypingProbe() : armTypingProbe()}>{stopTypingProbe ? "结束测量" : "测一下卡顿"}</button>
        </div>
        {report && <div role="status" style={{marginTop:10,whiteSpace:"pre-line",overflowWrap:"anywhere"}}>{report}</div>}
    </section>;
}

export function PhoneSettingsApp({ onClose, onNotice }: SettingsPageProps) {
    const [currentPage, setCurrentPage] = useState<SubPage>("main");
    const [subpageTitle, setSubpageTitle] = useState<string | null>(null);
    const [subpageRightActions, setSubpageRightActions] = useState<Record<string, ReactNode>>({});
    const [overrideBack, setOverrideBack] = useState<(() => void) | null>(null);
    const [timeAware, setTimeAware] = useState(true);
    const [promptViewerEnabled, setPromptViewerEnabled] = useState(false);
    const [quickActionEnabled, setQuickActionEnabled] = useState(false);
    const [roleplayDiscussionEnabled, setRoleplayDiscussionEnabled] = useState(false);
    const [combinedFloatingTools, setCombinedFloatingTools] = useState(false);
    const [floatingDockEnabled, setFloatingDockEnabled] = useState(false);
    const [floatingDockSheetOpen, setFloatingDockSheetOpen] = useState(false);
    const [keepAlive, setKeepAlive] = useState(false);
    // 角色电脑：施工中弹窗（返回 / 仍要看看）
    const pageBodyRef = useRef<HTMLDivElement | null>(null);

    // ── 账号：显示当前登录 / 修改密码 / 退出登录 ──
    const selfHostedMode = isSelfHostedModeEnabled();
    const { account, logout } = useAccount();
    const [pwdModalOpen, setPwdModalOpen] = useState(false);
    const [oldPwd, setOldPwd] = useState("");
    const [newPwd, setNewPwd] = useState("");
    const [confirmPwd, setConfirmPwd] = useState("");
    const [pwdBusy, setPwdBusy] = useState(false);
    const [pwdError, setPwdError] = useState("");
    const [confirmLogout, setConfirmLogout] = useState(false);
    const [accountSheetOpen, setAccountSheetOpen] = useState(false);

    // ── 管理中心入口：仅 role=admin 的账号可见 ──
    const [isAdmin, setIsAdmin] = useState(false);
    useEffect(() => {
        if (selfHostedMode || !account) return;
        let cancelled = false;
        void fetchIsAdmin().then(result => { if (!cancelled) setIsAdmin(result); });
        return () => { cancelled = true; };
    }, [selfHostedMode, account]);

    const closePwdModal = () => {
        if (pwdBusy) return;
        setPwdModalOpen(false);
        setOldPwd("");
        setNewPwd("");
        setConfirmPwd("");
        setPwdError("");
    };

    const handleChangePassword = async () => {
        if (pwdBusy) return;
        if (!oldPwd || !newPwd) { setPwdError("请填写当前密码和新密码。"); return; }
        if (newPwd.length < 6) { setPwdError("新密码至少需要 6 位。"); return; }
        if (newPwd !== confirmPwd) { setPwdError("两次输入的新密码不一致。"); return; }
        setPwdBusy(true);
        setPwdError("");
        try {
            const result = await changeAccountPassword({ oldPassword: oldPwd, newPassword: newPwd });
            if (!result.ok) { setPwdError(result.error || "修改失败。"); return; }
            setPwdModalOpen(false);
            setOldPwd("");
            setNewPwd("");
            setConfirmPwd("");
            onNotice("密码已修改");
        } finally {
            setPwdBusy(false);
        }
    };

    const handleCopyUsername = () => {
        if (navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(account.username).then(() => onNotice("用户名已复制"));
        } else {
            onNotice(`用户名：${account.username}`);
        }
    };

    const defaultTitle = currentPage === "main"
        ? "设置"
        : currentPage === "api" || currentPage === "voice" || currentPage === "imageGeneration" || currentPage === "presets" || currentPage === "worldbook" || currentPage === "regex" || currentPage === "identity"
            ? ""
            : currentPage === "moderation"
                ? "管理中心"
                : SETTINGS_MENU.find(m => m.id === currentPage)?.label || "设置";
    const title = subpageTitle || defaultTitle;

    const setSubpageRightAction = useCallback((page: string, action: ReactNode | null) => {
        setSubpageRightActions(prev => {
            if (action === null) {
                const next = { ...prev };
                delete next[page];
                return next;
            }
            return { ...prev, [page]: action };
        });
    }, []);

    const handleBack = () => {
        if (overrideBack) {
            overrideBack();
        } else if (currentPage !== "main") {
            setCurrentPage("main");
            setSubpageTitle(null);
            setOverrideBack(null);
        } else {
            onClose();
        }
    };

    const makeCardItem = (item: typeof SETTINGS_MENU[number]): CardItem => ({
        id: item.id,
        icon: item.icon,
        label: item.label,
        desc: item.desc,
        iconColor: item.iconColor,
        glassIcon: item.glass,
        onClick: () => {
            // 施工中：角色电脑先弹提示，可选择仍要看看
            setCurrentPage(item.id as SubPage);
        },
    });

    const handleTimeAwareChange = useCallback((next: boolean) => {
        setTimeAware(next);
        saveChatAppSettings({ ...loadChatAppSettings(), timeAware: next });
        onNotice(next ? "已开启全局真实时间感知" : "已关闭全局真实时间感知");
    }, [onNotice]);

    const handlePromptViewerChange = useCallback((next: boolean) => {
        setPromptViewerEnabled(next);
        saveChatAppSettings({ ...loadChatAppSettings(), promptViewerEnabled: next });
        onNotice(next ? "已开启提示词查看器" : "已关闭提示词查看器");
    }, [onNotice]);

    const handleQuickActionChange = useCallback((next: boolean) => {
        setQuickActionEnabled(next);
        saveChatAppSettings({ ...loadChatAppSettings(), quickActionEnabled: next });
        onNotice(next ? "已开启快捷操作" : "已关闭快捷操作");
    }, [onNotice]);

    const handleFloatingDockChange = useCallback((next: boolean) => {
        setFloatingDockEnabled(next);
        saveChatAppSettings({ ...loadChatAppSettings(), floatingDockEnabled: next });
        onNotice(next ? "已开启悬浮球贴边收拢" : "已关闭悬浮球贴边收拢");
    }, [onNotice]);

    const handleKeepAliveChange = useCallback((next: boolean) => {
        setKeepAlive(next);
        saveKeepAlive(next);
        // use-weixin-bridge 监听这个事件来起停保活（与微信 Bot 的启用状态无关）
        window.dispatchEvent(new CustomEvent("weixin-config-changed"));
        onNotice(next ? "已开启后台保活" : "已关闭后台保活");
    }, [onNotice]);

    const imageGenerationItem = SETTINGS_MENU.find(i => i.id === "imageGeneration")!;
    const imageGenerationFeaturedItem: FeaturedCardItem = {
        id: imageGenerationItem.id,
        icon: imageGenerationItem.icon,
        label: imageGenerationItem.label,
        desc: imageGenerationItem.desc,
        iconColor: imageGenerationItem.iconColor,
        glassIcon: imageGenerationItem.glass,
        onClick: () => setCurrentPage("imageGeneration"),
    };

    const cloudItem = SETTINGS_MENU.find(i => i.id === "cloud")!;
    const cloudFeaturedItem: FeaturedCardItem = {
        id: cloudItem.id,
        icon: cloudItem.icon,
        label: cloudItem.label,
        desc: cloudItem.desc,
        iconColor: cloudItem.iconColor,
        onClick: () => setCurrentPage("cloud"),
    };

    const agentComputerItem = SETTINGS_MENU.find(i => i.id === "agentComputer")!;
    const agentComputerFeaturedItem: FeaturedCardItem = {
        id: agentComputerItem.id,
        icon: agentComputerItem.icon,
        label: agentComputerItem.label,
        desc: agentComputerItem.desc,
        iconColor: agentComputerItem.iconColor,
        glassIcon: agentComputerItem.glass,
        onClick: () => setCurrentPage("agentComputer"),
    };

    const bindingItem = SETTINGS_MENU.find(i => i.id === "binding")!;
    const bindingFeaturedItem: FeaturedCardItem = {
        id: bindingItem.id,
        icon: bindingItem.icon,
        label: bindingItem.label,
        desc: bindingItem.desc,
        iconColor: bindingItem.iconColor,
        glassIcon: bindingItem.glass,
        onClick: () => setCurrentPage("binding"),
    };

    const renderSubPage = () => {
        switch (currentPage) {
            case "api":
                return <ApiSettings />;
            case "voice":
                return <VoiceSettings />;
            case "imageGeneration":
                return <ImageGenerationSettings />;
            case "presets":
                return <PresetManager isActive />;
            case "worldbook":
                return <WorldBookManager isActive />;
            case "regex":
                return <RegexManager isActive />;
            case "performance":
                return <FloatPerformance />;
            case "data":
                return <DataManagement onNotice={onNotice} />;
            case "binding":
                return <BindingManager />;
            case "cloud":
                return <CloudServicesPage />;
            case "weixin":
                return <WeixinSettings onOpenCloudServices={() => setCurrentPage("cloud")} />;
            case "toolbox":
                return <ToolboxSettings />;
            case "agentComputer":
                return <AgentComputerSettings onNotice={onNotice} />;
            case "moderation":
                return <ModerationCenter onNotice={onNotice} />;
            case "identity":
                return <UserIdentitySettings />;
            case "about":
                return <AboutDeclaration />;
            default:
                return null;
        }
    };

    useLayoutEffect(() => {
        pageBodyRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }, [currentPage]);

    // Check for pending mascot navigation mode on mount (stored by desktop-shell)
    useEffect(() => {
        const pending = sessionStorage.getItem("mascot-settings-mode");
        if (pending) {
            sessionStorage.removeItem("mascot-settings-mode");
            if (SETTINGS_MENU.some(m => m.id === pending)) {
                setCurrentPage(pending as SubPage);
            }
        }
    }, []);

    useEffect(() => {
        const settings = loadChatAppSettings();
        setTimeAware(settings.timeAware !== false);
        setPromptViewerEnabled(settings.promptViewerEnabled === true);
        setQuickActionEnabled(settings.quickActionEnabled === true);
        setFloatingDockEnabled(settings.floatingDockEnabled === true);
        setRoleplayDiscussionEnabled(settings.roleplayDiscussionEnabled === true);
        setCombinedFloatingTools(settings.combinedFloatingTools === true);
        setKeepAlive(loadKeepAlive());
    }, []);

    // Listen for mascot navigation mode (e.g. jump to worldbook/regex tab)
    useEffect(() => {
        const onMode = (e: Event) => {
            const { mode } = (e as CustomEvent).detail ?? {};
            if (mode && SETTINGS_MENU.some(m => m.id === mode)) {
                setCurrentPage(mode as SubPage);
            }
        };
        window.addEventListener("mascot-navigate-mode", onMode);
        return () => window.removeEventListener("mascot-navigate-mode", onMode);
    }, []);

    // Listen for internal settings tab navigation (e.g. mascot "修改绑定" button)
    useEffect(() => {
        const onNav = (e: Event) => {
            const { page } = (e as CustomEvent).detail ?? {};
            if (page) setCurrentPage(page as SubPage);
        };
        window.addEventListener("settings-navigate", onNav);
        return () => window.removeEventListener("settings-navigate", onNav);
    }, []);

    return (
        <SettingsContext.Provider value={{ setSubpageTitle, setOverrideBack, setSubpageRightAction }}>
            <PageShell title={title} onBack={handleBack} rightAction={currentPage !== "main" ? subpageRightActions[currentPage] : undefined} bodyRef={pageBodyRef}>
                {currentPage === "main" && (
                    <div className="page-menu settings-main-menu">
                        <button type="button" onClick={() => setCurrentPage("performance")}
                            style={{display:"flex",alignItems:"center",width:"100%",gap:12,textAlign:"left",color:"var(--c-text)",background:"var(--c-card)",padding:16,borderRadius:18,border:"1px solid #77918d30"}}>
                            <span style={{display:"grid",placeItems:"center",height:40,width:40,borderRadius:14,background:"#136f68",color:"white"}}><Activity size={23} /></span>
                            <span style={{flex:1}}><strong style={{display:"block",fontSize:16}}>运行优化</strong><span style={{fontSize:13,opacity:.8}}>查看本机占用 · 释放临时缓存</span></span>
                            <ChevronRight size={18} />
                        </button>
                        <TypingDiagnostics />
                        {!selfHostedMode && (
                            <button type="button" className="settings-account-card" onClick={() => setAccountSheetOpen(true)}>
                                <span className="settings-account-avatar"><GlassIcon name="account" /></span>
                                <span className="settings-account-copy">
                                    <span className="settings-account-name">{account.displayName || account.username}</span>
                                    <span className="settings-account-sub">账号、密码与登录</span>
                                </span>
                                <ChevronRight size={18} className="settings-account-chevron" />
                            </button>
                        )}
                        <CardGrid
                            label="API Config"
                            labelClassName="settings-menu-section-title"
                            items={SETTINGS_MENU.filter(item => ["api", "voice"].includes(item.id)).map(makeCardItem)}
                        />
                        <button
                            type="button"
                            className="menu-item w-full text-left"
                            style={{ gap: 12, minHeight: 62, borderRadius: 18, background: "var(--c-card, rgba(255,255,255,.78))" }}
                            onClick={() => {
                                const issue = openPrivateRoutes(account.id);
                                if (issue) onNotice(issue);
                            }}
                        >
                            <span className="card-icon card-icon-glass" aria-hidden="true">
                                <GlassIcon name="binding" />
                            </span>
                            <span className="menu-label-group min-w-0 flex-1">
                                <span className="menu-label">私人线路同步</span>
                                <span className="menu-desc">与屿电配对 · 选择要同步的 API</span>
                            </span>
                            <ChevronRight size={18} aria-hidden="true" className="shrink-0" />
                        </button>
                        <button
                            type="button"
                            className="menu-item w-full text-left"
                            style={{ gap: 12, minHeight: 62, borderRadius: 18, background: "var(--c-card, rgba(255,255,255,.78))" }}
                            onClick={() => {
                                if (window !== window.top || location.origin !== "https://lyro-float-phone.netlify.app") {
                                    onNotice("请在 Float 正式站或原桌面应用里打开。");
                                    return;
                                }
                                if (document.querySelector("[data-progress-check]")) {
                                    onNotice("正在核对换机状态，完成后再点一次。");
                                    return;
                                }
                                if (location.hash !== "#isline-cloud") {
                                    history.replaceState(history.state, "", location.pathname + location.search + "#isline-cloud");
                                }
                                window.dispatchEvent(new HashChangeEvent("hashchange"));
                            }}
                        >
                            <span className="card-icon card-icon-glass" aria-hidden="true">
                                <CloudUpload size={22} />
                            </span>
                            <span className="menu-label-group min-w-0 flex-1">
                                <span className="menu-label">与 isline 同步</span>
                                <span className="menu-desc">世界书 · 角色预设与全局预设</span>
                            </span>
                            <ChevronRight size={18} aria-hidden="true" className="shrink-0" />
                        </button>
                        <button
                            type="button"
                            className="menu-item w-full text-left"
                            style={{ gap: 12, minHeight: 62, borderRadius: 18, background: "var(--c-card, rgba(255,255,255,.78))" }}
                            onClick={() => {
                                if (!window.dispatchEvent(new Event("float-before-handoff", { cancelable: true }))) {
                                    onNotice("请等存档或回复完成后再打开保存与换机。");
                                    return;
                                }
                                window.location.replace("/float-link.html");
                            }}
                        >
                            <span className="card-icon card-icon-glass" aria-hidden="true"><HardDrive size={22} /></span>
                            <span className="menu-label-group min-w-0 flex-1">
                                <span className="menu-label">保存与换机</span>
                                <span className="menu-desc">自动保存开关 · 手动存档 · 本机直开</span>
                            </span>
                            <ChevronRight size={18} aria-hidden="true" className="shrink-0" />
                        </button>
                        <div className="settings-data-rules-section">
                            <h3 className="settings-menu-section-title">Data & Rules</h3>
                            <div className="mt-[10px] flex flex-col gap-3">
                                <CardGrid
                                    items={SETTINGS_MENU.filter(item => ["presets", "worldbook", "regex", "data"].includes(item.id)).map(makeCardItem)}
                                />
                                <FeaturedCard item={bindingFeaturedItem} />
                            </div>
                        </div>
                        <div className="settings-image-generation-section">
                            <h3 className="settings-menu-section-title">Image Generation</h3>
                            <div className="mt-[10px]">
                                <FeaturedCard item={imageGenerationFeaturedItem} />
                            </div>
                        </div>
                        <div>
                            <h3 className="settings-menu-section-title">Connections</h3>
                            <div className="mt-[10px]">
                                <FeaturedCard item={cloudFeaturedItem} />
                            </div>
                            <div className="mt-[10px]">
                                <CardGrid
                                    items={SETTINGS_MENU.filter(item => ["weixin", "toolbox"].includes(item.id)).map(makeCardItem)}
                                />
                            </div>
                            <div className="mt-[10px]">
                                <FeaturedCard item={agentComputerFeaturedItem} />
                            </div>
                        </div>
                        <div className="settings-realtime-section">
                            <h3 className="settings-menu-section-title">Runtime</h3>
                            <div className="app-card card-featured settings-toggle-card">
                                <span className="card-icon card-icon-glass">
                                    <GlassIcon name="time-aware" />
                                </span>
                                <div className="card-featured-body">
                                    <div className="card-featured-label">真实时间感知</div>
                                    <div className="card-featured-desc">控制全局历史事件流中是否注入时间戳</div>
                                </div>
                                <Toggle checked={timeAware} onChange={handleTimeAwareChange} className="settings-toggle-control" />
                            </div>
                            <div className="app-card card-featured settings-toggle-card">
                                <span className="card-icon card-icon-glass">
                                    <GlassIcon name="keep-alive" />
                                </span>
                                <div className="card-featured-body">
                                    <div className="card-featured-label">后台保活</div>
                                    <div className="card-featured-desc">切到后台时尽量保持网页运行，主动消息与轮询不中断</div>
                                </div>
                                <Toggle checked={keepAlive} onChange={handleKeepAliveChange} className="settings-toggle-control" />
                            </div>
                        </div>
                        {isAdmin ? (
                            <div className="settings-moderation-section">
                                <h3 className="settings-menu-section-title">Moderation</h3>
                                <div className="app-card card-featured settings-toggle-card" role="button" tabIndex={0} style={{ cursor: "pointer" }} onClick={() => setCurrentPage("moderation")}>
                                    <span className="card-icon card-icon-glass">
                                        <GlassIcon name="moderation" />
                                    </span>
                                    <div className="card-featured-body">
                                        <div className="card-featured-label">管理中心</div>
                                        <div className="card-featured-desc">举报队列、应用审核与用户封禁</div>
                                    </div>
                                    <ChevronRight size={18} className="settings-account-chevron" />
                                </div>
                            </div>
                        ) : null}
                        <div className="settings-tools-section">
                            <div className="settings-tools-header">
                                <div className="settings-tools-title-wrap">
                                    <h3 className="settings-menu-section-title">Tools</h3>
                                    <button
                                        type="button"
                                        className="settings-tools-info-btn"
                                        onClick={() => setFloatingDockSheetOpen(true)}
                                        aria-label="悬浮球偏好设置"
                                        title="悬浮球偏好设置"
                                    >
                                        <span className="settings-tools-info-circle">
                                            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                                <path d="M15.32 18.27L15.10 19.19Q14.09 19.58 13.49 19.79Q12.89 20 12.10 20Q10.88 20 10.21 19.41Q9.53 18.81 9.53 17.90Q9.53 17.54 9.58 17.17Q9.63 16.80 9.74 16.33L10.58 13.37Q10.69 12.94 10.77 12.56Q10.84 12.18 10.84 11.86Q10.84 11.29 10.61 11.07Q10.37 10.85 9.71 10.85Q9.39 10.85 9.05 10.95Q8.71 11.05 8.46 11.14L8.69 10.23Q9.51 9.89 10.26 9.65Q11.01 9.41 11.69 9.41Q12.89 9.41 13.55 10Q14.20 10.58 14.20 11.52Q14.20 11.71 14.16 12.20Q14.11 12.69 13.99 13.09L13.16 16.05Q13.06 16.40 12.98 16.86Q12.89 17.32 12.89 17.55Q12.89 18.14 13.16 18.35Q13.42 18.57 14.07 18.57Q14.38 18.57 14.76 18.46Q15.15 18.35 15.32 18.27M15.54 5.87Q15.54 6.64 14.95 7.18Q14.37 7.73 13.54 7.73Q12.72 7.73 12.13 7.18Q11.54 6.64 11.54 5.87Q11.54 5.10 12.13 4.55Q12.72 4 13.54 4Q14.37 4 14.95 4.55Q15.54 5.10 15.54 5.87" />
                                            </svg>
                                        </span>
                                    </button>
                                </div>
                            </div>
                            <div className="menu-group settings-tools-menu">
                                <div className="menu-item settings-tools-menu-item">
                                    <span className="card-icon card-icon-glass">
                                        <GlassIcon name="prompt-viewer" />
                                    </span>
                                    <span className="settings-tools-menu-copy">
                                        <span className="menu-label appearance-menu-item-label">提示词查看器</span>
                                        <span className="menu-desc settings-tools-menu-desc">开启后显示悬浮按钮，可查看当前提示词</span>
                                    </span>
                                    <span className="menu-right settings-tools-menu-toggle">
                                        <Toggle checked={promptViewerEnabled} onChange={handlePromptViewerChange} className="settings-toggle-control" />
                                    </span>
                                </div>
                                <div className="menu-item settings-tools-menu-item">
                                    <span className="card-icon card-icon-glass">
                                        <GlassIcon name="quick-action" />
                                    </span>
                                    <span className="settings-tools-menu-copy">
                                        <span className="menu-label appearance-menu-item-label">快捷操作</span>
                                        <span className="menu-desc settings-tools-menu-desc">快速切换 API 与世界书</span>
                                    </span>
                                    <span className="menu-right settings-tools-menu-toggle">
                                        <Toggle checked={quickActionEnabled} onChange={handleQuickActionChange} className="settings-toggle-control" />
                                    </span>
                                </div>
                                <div className="menu-item settings-tools-menu-item">
                                    <span className="card-icon card-icon-glass"><MessagesSquare size={20} /></span>
                                    <span className="settings-tools-menu-copy">
                                        <span className="menu-label appearance-menu-item-label">破壁聊天</span>
                                        <span className="menu-desc settings-tools-menu-desc">带着当前场景和模型聊角色扮演</span>
                                    </span>
                                    <span className="menu-right settings-tools-menu-toggle">
                                        <Toggle checked={roleplayDiscussionEnabled} onChange={next => {
                                            setRoleplayDiscussionEnabled(next);
                                            saveChatAppSettings({ ...loadChatAppSettings(), roleplayDiscussionEnabled: next });
                                        }} className="settings-toggle-control" />
                                    </span>
                                </div>
                                <div className="menu-item settings-tools-menu-item">
                                    <span className="card-icon card-icon-glass"><LayoutGrid size={20} /></span>
                                    <span className="settings-tools-menu-copy">
                                        <span className="menu-label appearance-menu-item-label">三合一悬浮球</span>
                                        <span className="menu-desc settings-tools-menu-desc">点主球扇形展开已开启的工具</span>
                                    </span>
                                    <span className="menu-right settings-tools-menu-toggle">
                                        <Toggle checked={combinedFloatingTools} onChange={next => {
                                            setCombinedFloatingTools(next);
                                            saveChatAppSettings({ ...loadChatAppSettings(), combinedFloatingTools: next });
                                        }} className="settings-toggle-control" />
                                    </span>
                                </div>
                            </div>
                        </div>
                        <CardGrid
                            label="User"
                            labelClassName="settings-menu-section-title"
                            items={SETTINGS_MENU.filter(item => ["identity", "about"].includes(item.id)).map(makeCardItem)}
                        />
                        {floatingDockSheetOpen && (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setFloatingDockSheetOpen(false)}>
                                <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <span style={{ width: 44 }} />
                                        <h3 className="modal-title">悬浮球设置</h3>
                                        <button className="modal-header-btn modal-header-btn-muted" onClick={() => setFloatingDockSheetOpen(false)} aria-label="关闭"><X size={18} /></button>
                                    </div>
                                    <div className="modal-body modal-body-tight" data-ui="modal-body">
                                        <div className="menu-group">
                                            <div className="menu-item settings-tools-menu-item">
                                                <span className="card-icon card-icon-glass">
                                                    <SlidersHorizontal size={20} strokeWidth={1.8} />
                                                </span>
                                                <span className="settings-tools-menu-copy">
                                                    <span className="menu-label appearance-menu-item-label">贴边半透明收拢模式</span>
                                                </span>
                                                <span className="menu-right settings-tools-menu-toggle">
                                                    <Toggle checked={floatingDockEnabled} onChange={handleFloatingDockChange} className="settings-toggle-control" />
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                        {accountSheetOpen && (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setAccountSheetOpen(false)}>
                                <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button className="modal-header-btn modal-header-btn-muted" onClick={() => setAccountSheetOpen(false)}><X size={18} /></button>
                                        <h3 className="modal-title">账号</h3>
                                        <span style={{ width: 44 }} />
                                    </div>
                                    <div className="modal-body modal-body-tight" data-ui="modal-body">
                                        <div className="menu-group">
                                            <div className="menu-item settings-tools-menu-item">
                                                <span className="card-icon" style={accountIconStyle}>
                                                    <UserCircle size={22} strokeWidth={1.75} />
                                                </span>
                                                <span className="settings-tools-menu-copy">
                                                    <span className="menu-label appearance-menu-item-label">当前账号</span>
                                                    <span className="menu-desc settings-tools-menu-desc">@{account.username}</span>
                                                </span>
                                                <span className="menu-right">
                                                    <button className="ui-btn ui-btn-outline py-1 px-3 ts-12" style={{ whiteSpace: "nowrap" }} onClick={handleCopyUsername}>复制</button>
                                                </span>
                                            </div>
                                            <button type="button" className="menu-item settings-tools-menu-item w-full text-left" onClick={() => { setAccountSheetOpen(false); setPwdModalOpen(true); }}>
                                                <span className="card-icon" style={passwordIconStyle}>
                                                    <KeyRound size={22} strokeWidth={1.75} />
                                                </span>
                                                <span className="settings-tools-menu-copy">
                                                    <span className="menu-label appearance-menu-item-label">修改密码</span>
                                                    <span className="menu-desc settings-tools-menu-desc">需验证当前密码</span>
                                                </span>
                                                <span className="menu-right"><ChevronRight size={17} className="settings-account-chevron" /></span>
                                            </button>
                                            <button type="button" className="menu-item settings-tools-menu-item w-full text-left" onClick={() => { setAccountSheetOpen(false); setConfirmLogout(true); }}>
                                                <span className="card-icon" style={logoutIconStyle}>
                                                    <LogOut size={22} strokeWidth={1.75} />
                                                </span>
                                                <span className="settings-tools-menu-copy">
                                                    <span className="menu-label appearance-menu-item-label" style={{ color: "var(--c-danger)" }}>退出登录</span>
                                                    <span className="menu-desc settings-tools-menu-desc">退出后需重新输入用户名和密码</span>
                                                </span>
                                                <span className="menu-right"><ChevronRight size={17} className="settings-account-chevron" /></span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {pwdModalOpen && (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={closePwdModal}>
                                <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button className="modal-header-btn modal-header-btn-muted" onClick={closePwdModal} disabled={pwdBusy}><X size={18} /></button>
                                        <h3 className="modal-title">修改密码</h3>
                                        <button className="modal-header-btn modal-header-btn-action" onClick={() => void handleChangePassword()} disabled={pwdBusy}>
                                            {pwdBusy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />}
                                        </button>
                                    </div>
                                    <div className="modal-body" data-ui="modal-body">
                                        <div className="flex flex-col gap-3 px-1">
                                            <input type="password" className="ui-input" placeholder="当前密码" autoComplete="current-password"
                                                value={oldPwd} onChange={event => setOldPwd(event.target.value)} />
                                            <input type="password" className="ui-input" placeholder="新密码（至少 6 位）" autoComplete="new-password"
                                                value={newPwd} onChange={event => setNewPwd(event.target.value)} />
                                            <input type="password" className="ui-input" placeholder="确认新密码" autoComplete="new-password"
                                                value={confirmPwd} onChange={event => setConfirmPwd(event.target.value)} />
                                            {pwdError ? <p className="ts-12" style={{ color: "var(--c-danger)" }}>{pwdError}</p> : null}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {confirmLogout && (
                            <ConfirmDialog
                                title="退出登录"
                                message={`当前账号 @${account.username}。退出后需要重新输入用户名和密码才能登录，密码无法找回，请确认已牢记。`}
                                icon={LogOut}
                                variant="danger"
                                confirmLabel="退出登录"
                                onConfirm={() => { setConfirmLogout(false); void logout(); }}
                                onCancel={() => setConfirmLogout(false)}
                            />
                        )}
                    </div>
                )}

                {currentPage !== "main" && (
                    // shrink-0：page-body 是 flex 容器，包裹层默认可压缩——内容超一屏时会被压到
                    // 恰好一屏高、卡片从中溢出，底部 padding 落不到内容末尾，最后一张卡贴死滚动边界
                    //（iOS 底部工具栏/安全区一盖就"没放下又滚不动"）。尾部留白 = 原 pb-8 + 安全区。
                    <div className="block min-h-full shrink-0 p-4 box-border" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
                        {renderSubPage()}
                    </div>
                )}
            </PageShell>
        </SettingsContext.Provider>
    );
}
