import type { ChatMessage } from "./chat-storage";
import type { LLMMessage } from "./llm-prompt-assembler";

type Context = {
  scene: "chat" | "group" | "story";
  sessionId?: string;
  speakers: string[];
  history: ChatMessage[];
  enabled?: boolean;
  instruction?: string;
};

const heading = "【中文对白与心声】";
const preserve = /(?:逐字|原样|一字不改|一字不差|照抄|照读|原封不动)|(?:只用|请用|改用|全程用|用|切换到)\s*(?:英|日|韩|法|德|俄|西班牙|意大利|葡萄牙|粤|泰|阿拉伯)(?:文|语)|(?:reply|answer|write) (?:only )?in (?!chinese)/i;

// Look only at the request's already scoped history. Return fixed categories,
// never quotations, names, hidden text or model reasoning. No second request.
export function applyCharacterExpression(messages: LLMMessage[], context: Context) {
  if (context.enabled === false || messages.some(m => m.role === "system" && typeof m.content === "string" && m.content.startsWith(heading))) return;
  const { scene, sessionId, speakers, history } = context;
  const recent = history.slice(-24).filter(row => sessionId && row.sessionId === sessionId && !row.isRetracted
    && (!row.status || row.status === "sent" || row.status === "read") && !row.mediaType);
  const lastUser = recent.slice().reverse().find(row => row.role === "user");
  if (preserve.test(context.instruction || "") || preserve.test(lastUser?.content || "")) return;

  const voices = new Map<string, { starts: Map<string, number>; judge: boolean; longing: boolean }>();
  for (const row of recent) {
    if (row.role !== "assistant" || typeof row.content !== "string") continue;
    const id = row.senderCharacterId || (scene === "group" || speakers.length !== 1 ? "" : speakers[0]);
    if (!id || !speakers.includes(id)) continue;
    const voice = voices.get(id) ?? { starts: new Map<string, number>(), judge: false, longing: false };
    voices.set(id, voice);
    const text = row.content.slice(-2400).replace(/\[[^\]\n]{1,60}\]\s*[:：]?/g, "").replace(/\s+/g, "");
    const lines = scene === "story" ? Array.from(text.matchAll(/「([^」]+)」/g), m => m[1]) : [text];
    for (const line of lines) {
      const start = line.match(/^[“「…，。]*([\u3400-\u9fff]{3})/)?.[1];
      if (start) voice.starts.set(start, (voice.starts.get(start) ?? 0) + 1);
      if (/(?:^|[，。！？…“「])(?:这次|那就|这回|还)?算你[\u3400-\u9fff]/.test(line)) voice.judge = true;
    }
    const inner = scene === "story" ? text : (typeof row.innerMonologue === "string" ? row.innerMonologue.slice(-800) : "");
    if (/(?:恨不得|巴不得|好想|想要|想立刻|想马上).{0,22}(?:抱|搂|揉进|揽|亲|吻)/.test(inner)) voice.longing = true;
  }
  const used = [...voices.values()];
  const repetitive = used.some(v => [...v.starts.values()].some(n => n >= 2));
  const rules = [
    heading + "只约束本轮中文创作。沿用指定语言、格式、视角和人物本来的称呼、语气与分寸。引文和原话照留。",
    scene === "story" ? "接着眼前发生的事写。人物站在哪里、手上还在做什么，会影响他何时开口、话说多长。把玩家的反应留给玩家。"
      : scene === "group" ? "各人只接自己听见、在意的那一处。有人接梗，有人有别的意见，也可以不接。别让几个人用同一种语气轮流表态。"
      : "先听清对方刚才在说什么。顺着这个人此刻的心思接话，熟悉的背景可以省掉。允许改口、说半句、直说或岔开，不必每次都反问。",
    "别把调侃或亲近写成给人打分，少用「算你＋评语」作答。想念和爱意有时说得直白，有时藏在一件想一起做的事、忽然记起的小细节或一句没问出口的话里。只用有来由的细节，不编造共同经历。",
    "若本来就要写心声，写这一刻本人在意却没说出的那一点。可以犹豫、分心、有私心。别复述对白，也别总把想念收在立刻拥抱的冲动上。没有相应情绪就不硬写。",
    used.some(v => v.judge) ? "近期已有评判式打趣，这一轮避开这个句架，直接回应事情或说自己的反应。" : "",
    used.some(v => v.longing) ? "近期已写过迫不及待的身体接触。这次换一个真正不同的念头，别只换动词。" : "",
    repetitive ? "近期同一人有重复起句，保留说话习惯，换个切入点和节奏。" : "",
  ].filter(Boolean).join("\n");
  const entry: LLMMessage = { role: "system", content: rules, _debugMeta: { marker: scene === "story" ? "story-rules" : "character-expression" } };
  if (scene === "story") messages.push(entry);
  else {
    // Keep guidance in the system prefix for providers that convert later
    // system messages to user turns. Leave history and tool pairs untouched.
    const firstTurn = messages.findIndex(message => message.role !== "system");
    messages.splice(firstTurn < 0 ? messages.length : firstTurn, 0, entry);
  }
}
