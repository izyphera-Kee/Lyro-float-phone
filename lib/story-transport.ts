// Only interactive story turns opt in. Never infer a refusal from dialogue.
import { extractFinishReason, isTruncationFinishReason } from "./api-helpers";

export class StoryTransportError extends Error {
    constructor(message: string, readonly fragment = "", readonly modelRefusal = false) { super(message); }
}

type Reply = {
    choices?: Array<{ delta?: { refusal?: string }; message?: { refusal?: string } }>;
    delta?: { stop_reason?: string };
    promptFeedback?: { blockReason?: string };
    type?: string;
    error?: { code?: string; type?: string };
};

function marker(data: unknown) {
    const row = (data ?? {}) as Reply;
    const choice = row.choices?.[0];
    const reason = String(extractFinishReason(row as Record<string, unknown>) || row.delta?.stop_reason || "").toLowerCase();
    const code = String(row.error?.code || row.error?.type || "").toLowerCase();
    if (choice?.delta?.refusal || choice?.message?.refusal || row.type === "response.refusal.delta" ||
        (row.promptFeedback?.blockReason && row.promptFeedback.blockReason !== "BLOCK_REASON_UNSPECIFIED") ||
        /^(refusal|content_filter|safety|blocked|blocklist|prohibited_content|spii|image_safety|recitation|sensitive|content_policy_violation)$/.test(reason) ||
        /^(content_filter|content_policy_violation|safety|blocked|refusal)$/.test(code)) {
        const modelRefusal = !row.error && !row.promptFeedback?.blockReason &&
            Boolean(choice?.delta?.refusal || choice?.message?.refusal || row.type === "response.refusal.delta" ||
                /^(refusal|content_filter|safety)$/.test(reason));
        throw new StoryTransportError("接口明确拒绝或拦截了本轮。", "", modelRefusal);
    }
    if (isTruncationFinishReason(reason) || reason === "model_context_window_exceeded") return "limit";
    if (reason && reason !== "finish_reason_unspecified" && reason !== "null") {
        if (!/^(stop|end_turn|stop_sequence|completed|eos|eos_token|normal|complete)$/.test(reason)) return "other";
        return "end";
    }
    return row.type === "message_stop" ? "end" : "";
}

export class StoryTransport {
    private timer?: ReturnType<typeof setTimeout>;
    private expired = "";
    private phase = "";
    private text = "";
    private lastActivity = 0;
    constructor(private controller: AbortController, private progress: (s: string) => void) {
        this.arm(120, "接口 120 秒未响应");
    }
    dispose() { clearTimeout(this.timer); }
    private arm(seconds: number, label: string) {
        this.dispose();
        this.timer = setTimeout(() => {
            this.expired = label;
            this.controller.abort();
        }, seconds * 1000);
    }
    connected(stream: boolean) {
        this.progress(stream ? "已连接，等待首段" : "已连接，等待完整回复");
        this.arm(stream ? 120 : 180, stream ? "已连接，120 秒未收到有效内容" : "180 秒未收到完整回复");
    }
    // Heartbeats and usage-only records must not keep a stalled story alive.
    observe(data: unknown, text = "", reasoning = "") {
        const state = marker(data);
        this.text += text;
        if (state === "limit") throw new StoryTransportError("本轮已达到输出或上下文上限。", this.text);
        if (state === "other") throw new StoryTransportError("接口返回了异常结束标记。", this.text);
        if (state === "end") return true;
        if (text || reasoning) {
            const phase = this.text ? "正在接收正文" : "已收到推理，等待正文";
            const now = Date.now();
            if (phase !== this.phase || now - this.lastActivity >= 500) {
                if (phase !== this.phase) this.progress(phase);
                this.phase = phase;
                this.lastActivity = now;
                this.arm(90, "回复中途停止，90 秒未收到新内容");
            }
        }
        return false;
    }
    checkHttp(status: number, body: string) {
        let data: unknown;
        try { data = JSON.parse(body); } catch { return; }
        // HTTP rejections are terminal even if an intermediary wraps them as choices.
        try { marker(data); } catch { throw new StoryTransportError("接口明确拒绝或拦截了本轮。"); }
        if (status === 413 || (data as Reply | null)?.error?.code === "context_length_exceeded")
            throw new StoryTransportError("本轮输入超过接口容量，请缩短上下文。");
    }
    incomplete() {
        throw new StoryTransportError("连接结束，未收到完整结束标记。", this.text);
    }
    failure(error: unknown, external?: AbortSignal) {
        if (external?.aborted || error instanceof StoryTransportError) throw error;
        if (this.expired) throw new StoryTransportError(this.expired + "。", this.text);
        if (this.controller.signal.aborted) throw new StoryTransportError("本次请求已超时。", this.text);
        if (this.text) throw new StoryTransportError("接收剧情时连接中断。", this.text);
    }
}

// A short, unquoted service-style reply can be returned with finish_reason=stop.
// Keep it readable as a draft, without treating a character's "no" as an API event.
export function looksLikeServiceReply(visible: string) {
    const text = visible.trim().replace(/^\*\*([^\n*]{1,140})\*\*/, "$1");
    if (text.length > 900 || /^[「『【“"'‘]|^.{1,12}[:：][「『“"]/.test(text)) return false;
    const zh = /^(?:(?:非常|很)?抱歉|对不起|不好意思)?[，,。！!\s]*(?:作为(?:一个|一名)?(?:AI|人工智能|语言模型)[^。\n]{0,24})?我(?:无法|不能|不便|没法|不可以)(?:继续|再|直接|为你|为您|帮助你|帮助您|协助你|协助您|提供|生成|创作|撰写|描写|描述|满足|完成|回应|处理|参与|续写|写出|写作|写|配合){1,6}[^。！\n]{0,45}(?:露骨|色情|性描写|性内容|性行为|成人内容|此类请求|这类请求|这类内容|此类内容|这个请求|这一请求|该请求|此请求|这段剧情|这个场景|这段情节|这段故事|这个故事|这段内容|这个话题|这类情节)/i;
    const en = /^(?:(?:i['’]m |i am )?(?:very )?sorry[,.!\s]+)?(?:as an? (?:ai|language model)[^\n]{0,30},\s*)?i (?:can['’]t|cannot|am unable to|won['’]t) (?:help|assist|comply|provide|generate|write|continue|create|participate|engage|fulfill)[^.\n]{0,65}(?:explicit|sexual content|pornograph|erotic content|that request|this request|this scene|this story|this narrative|this roleplay|that kind of content|with that[.!]|with this[.!])/i;
    return zh.test(text) || en.test(text);
}
