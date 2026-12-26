import type { ApiConfig } from "./settings-types";
import type { LLMMessage } from "./llm-prompt-assembler";
import type { StoryCharacterSettings } from "./story-storage";

type Family = NonNullable<StoryCharacterSettings["modelFamily"]>;

export function storyFamily(api: ApiConfig, override?: Family): Family {
  if (override && override !== "auto") return override;
  const id = [api.defaultModel, api.provider].join(" ");
  if (/claude|anthropic/i.test(id)) return "claude";
  if (/gemini|google|hydrogen|neon/i.test(id)) return "gemini";
  if (/deepseek/i.test(id)) return "deepseek";
  return "generic";
}

// Keep history, world-book depth entries and image parts intact. Only lift our
// own fixed instructions above the first turn on system-prefix transports.
export function storyRequest(messages: LLMMessage[], api: ApiConfig, family: Family | undefined) {
  const mode = storyFamily(api, family);
  if (mode === "generic") return messages;
  const rules = messages.filter(m => m._debugMeta?.marker === "story-rules");
  const rest = messages.filter(m => m._debugMeta?.marker !== "story-rules");
  if (!rules.length) return messages;
  const contract = rules.map(m => m.content).join("\n\n");
  const instruction = mode === "claude" ? "<story_rules>\n" + contract + "\n</story_rules>\n规则标签无需输出。"
    : mode === "deepseek" ? contract + "\n请直接输出完整剧情及所需区块，勿展示推理过程。"
    : contract;
  const prefix: LLMMessage = { role: "system", content: instruction };
  const start = rest.findIndex(m => m.role !== "system");
  return start < 0 ? [...rest, prefix] : [...rest.slice(0, start), prefix, ...rest.slice(start)];
}

export function storyVoice(name: string, user: string, settings?: StoryCharacterSettings) {
  const style = settings?.narrator === "first" ? "正文旁白以角色第一人称“我”叙述。"
    : settings?.narrator === "third" ? "正文旁白使用角色第三人称。"
    : "沿用本线已有的角色叙事视角。若无前文且文风没有指定，默认用角色第一人称“我”。";
  return [
    "【单人剧情】当前角色为「" + name + "」，用户为「" + user + "」。" + style,
    "用户输入中的“我”指用户。区分双方的动作、称呼和承诺。允许配角出现，禁止将示例、摘要或配角姓名套给当前角色。",
    "按时间先后承接最近聊天和本线剧情，保留已发生的地点、动作和关系变化。旧摘要与新进展冲突时以较新的事实为准。",
  ].join("\n");
}

// A single name in dialogue, visits to a friend's house and explicit new
// characters are legitimate. Require corroboration before rejecting a turn.
export function unexpectedLead(body: string, expected: string, known: string) {
  const opening = body.slice(0, 1800).replace(/「[^」]*」|“[^”]*”/g, "");
  if (!expected || opening.includes(expected)) return false;
  const place = /(?:^|\n)\s*(?:【|—+|\[|【场景】|地点[：:])\s*([\u3400-\u9fff]{2,4}?)(?:的)?(?:公寓|家中|家门口|住宅|别墅|住处)(?:[·・，,\s】\]]|$)/u.exec(opening);
  const identity = /(?:^|\n)\s*(?:男主(?:角)?|当前角色|叙事角色)\s*[：:]\s*([\u3400-\u9fff]{2,4})(?:[\s，。】]|$)/u.exec(opening);
  const candidate = identity?.[1] ?? place?.[1];
  if (!candidate || known.includes(candidate) || expected.includes(candidate)) return false;
  return Boolean(identity || opening.split("\n").some(line => line.trimStart().startsWith(candidate)));
}

export function storyRoutes(primary: ApiConfig, configured: ApiConfig[], ids: string[] | undefined, vision: boolean) {
  const routes = [primary];
  if (!Array.isArray(ids)) return routes;
  for (const id of ids.slice(0, 2)) {
    const next = configured.find(item => item.id === id);
    if (!next?.apiKey || !next.defaultModel || (vision && !next.enableImageRecognition)) continue;
    if (routes.some(item => item.id === id || (item.provider === next.provider && item.baseUrl === next.baseUrl
        && item.defaultModel === next.defaultModel && item.apiKey === next.apiKey))) continue;
    routes.push(next);
  }
  return routes;
}
