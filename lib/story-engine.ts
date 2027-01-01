import { storyCutOff, storyProse, joinStoryFragment } from "./story-fragment";
import { StoryTransportError, looksLikeServiceReply } from "./story-transport";
import { storyRequest, storyRoutes, storyVoice, storyTurnIssue } from "./story-compat";
import { loadShownImageDataUrl, STORY_REFERENCE_IMAGE_CONTEXT, formatStoryImageInput } from "./shown-image";
import { loadCharacters } from "./character-storage";
import {
  loadBindingConfig,
  loadApiConfigs,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { previewMessagesForApi, sendLLMRequest, sendLLMStreamRequest, shouldFallbackFromStreamError, ChatEngineError } from "./chat-engine";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { loadChatScope } from "./chat-scope-storage";
import { loadNativeTimelineAsync, prepareShortTermContext } from "./short-term-assembler";
import { buildCalendarScheduleMarker, getCurrentCalendarScheduleForPrompt } from "./calendar-storage";
import { getWeekStartIso } from "./calendar-utils";
import { parseStoryResponse } from "./story-parser";
import { STORY_PARSER_VERSION } from "./story-parser";
import { loadStoryGlobalSettings, loadStorySessions, loadStoryMessages, updateStoryRenderCache, resolveActiveStorySchemes, type StoryCharacterSettings, type StoryGlobalSettings, type StoryIllustration, type StoryMessage } from "./story-storage";
import { buildStoryIllustrationMessages, readStoryIllustration, storyIllustrationSettingsForRound, stripStoryIllustrationBlock } from "./story-illustration";
import { loadChatAppSettings, type ChatMessage } from "./chat-storage";
import { proseScope, withProse } from "./story-style-scope";
import { applyCharacterExpression } from "./character-expression";
import { MacroEngine } from "./macro-engine";
import { formatCharacterRelationsForPrompt } from "./character-world-storage";
import { formatPromptTimestamp } from "./prompt-time";
import { throwIfAborted } from "./abort-utils";

function rule(content: string): LLMMessage {
  return { role: "system", content, _debugMeta: { marker: "story-rules" } };
}

function illustrationRules(...args: Parameters<typeof buildStoryIllustrationMessages>) {
  return buildStoryIllustrationMessages(...args).map(message => rule(String(message.content)));
}

const DEFAULT_STORY_FOLD_TAGS = "think,thinking,summary,story_status,story_theater";
const DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS = "think,thinking,story_theater";
const STORY_VOICE_FORMAT_PROMPT = `# 剧情正文格式
请使用与“独家特调”一致的正文语义格式：
- 「对白」：仅包裹角色真正说出口的人声；每次说话分别包裹，不要在括号内重复角色名。
- *心声*：包裹角色没有说出口的内心想法。
- 【场景】：单独一行，用于地点、时间或场景过场。
- ~强调~：只强调需要突出的短语。
- “……”：只用于物品、动作、环境等非人声发出的声音，不作为角色对白。
- 对白标点唯一格式：无论用户或历史消息里的对话使用什么标点形式（“”、""、『』、''等），你输出的角色对白一律使用「」，不要模仿用户的标点。
旁白、动作以及用户的话不得写进「」；不要解释这些格式，也不要输出额外的语音清单。`;

function buildStoryBodyFormatPrompt(settings?: StoryCharacterSettings): string {
  let prompt = STORY_VOICE_FORMAT_PROMPT;
  if (settings?.innerThoughtGenerationEnabled === true) {
    prompt = prompt.replace("- *心声*：包裹角色没有说出口的内心想法。",
      "- *心声*：请结合在场角色的人设、经历和当前情境，自然补充适量未说出口的心理描写，用单个星号包裹为 *心声内容*。只描写角色，不替用户编造心理或决定；按剧情需要适量使用，保留正常的旁白、动作和对白。");
  }
  if (settings?.emphasisGenerationEnabled === true) {
    prompt = prompt.replace("- ~强调~：只强调需要突出的短语。",
      "- **重点**：请结合当前剧情，适量选出重要的情绪、动作或句子，用双星号包裹为 **重点内容**。避免整段加粗，避免反复强调同一句话。");
  }
  return prompt;
}

export type StoryGenerationOptions = {
  /** Empty opening retries have no history row to resolve a branch identity from. */
  sessionId?: string;
  sessionFoldTags?: string;
  sessionContextExcludedTags?: string;
  settings?: StoryCharacterSettings;
  globalSettings?: StoryGlobalSettings;
  round?: number;
  floatingChatContext?: string | (() => string);
  /** 多人剧情角色列表；第一个角色仍作为 API、预设和语音绑定的主角色。 */
  participantIds?: string[];
  storyOwnerType?: "single" | "group";
  storyMemory?: {
    independent?: boolean;
    inheritRecentMemory?: boolean;
    startedAt?: string;
    openingRecentMemory?: import("./opening-recent-memory").OpeningRecentMemory;
  };
  /** 仅本次重试生效的隐藏额外要求，不写入剧情消息。 */
  retryInstruction?: string;
  /** Explicit one-turn completion. Never persisted as a player message. */
  finishFragment?: string;
  onProgress?: (status: string) => void;
  onDelta?: (text: string) => void;
  onDiscardDraft?: () => void;
  signal?: AbortSignal;
};

function selectStoryPresetPrompts(preset: PresetConfig | null, selectedIds?: string[]): PresetConfig | null {
  if (!preset || selectedIds === undefined) return preset;
  const allowed = new Set(selectedIds);
  return {
    ...preset,
    prompts: preset.prompts.map((prompt) => prompt.marker ? prompt : { ...prompt, enabled: prompt.enabled && allowed.has(prompt.identifier) }),
    prompt_order: preset.prompt_order,
  };
}

function buildStorySettingsPrompt(
  settings: StoryCharacterSettings | undefined,
  userName: string,
  globalSettings?: StoryGlobalSettings,
  now = new Date(),
): string {
  const effective = settings || {};
  // 字数收敛到 50–10000：用户存 0/负数按 50 生效，超过 10000 按 10000 生效
  const minChars = Math.max(50, Math.min(10000, effective.minChars ?? 800));
  const maxChars = Math.max(minChars, Math.min(10000, effective.maxChars ?? 1500));
  // 方案定义统一存于公用仓库，角色设置只带“启用哪一个”的 id
  const { proseStyle, status, theater } = resolveActiveStorySchemes(effective);
  const proseRequirement = proseStyle?.prompt?.trim()
    ? `采用【${proseStyle.name}】文风：${proseStyle.prompt.trim()}`
    : (effective.proseStylePrompt?.trim() || effective.proseStyle?.trim() || "自然、连贯地推进剧情");
  return [
    "# 最高优先级：本轮剧情输出要求",
    `1. 正文以第二人称“你”称呼玩家「${userName}」。`,
    `2. 文风：${proseRequirement}`,
    `3. 字数：正文以 ${minChars}—${maxChars} 字为目标；不要凑字数。篇幅紧张时提前收尾，写完最后一句，闭合对白、强调和正文标签，再写附录。`,
    globalSettings?.timeAware !== false ? `4. 时间感知：当前时间为 ${formatPromptTimestamp(now.toISOString()) || now.toLocaleString()}，请正确理解时间先后、间隔和昼夜，不要虚构冲突时间。` : "",
    "输出前请静默检查人称、文风和字数是否全部满足，不要展示检查过程。",
    // 新建方案 prompt 留空时不注入（避免出现“文风方案【xxx】：”这样的空行）
    effective.extraPrompt?.trim() ? `额外要求：${effective.extraPrompt.trim()}` : "",
    ...(effective.customPromptEntries || []).filter((item) => item.enabled && item.content.trim()).map((item) => `专属条目【${item.name || "未命名"}】：${item.content.trim()}`),
    effective.statusGenerationEnabled !== false ? (status?.prompt?.trim() || "") : "",
    effective.theaterGenerationEnabled !== false ? (theater?.prompt?.trim() || "") : "",
    effective.statusGenerationEnabled !== false && status?.prompt?.includes("<story_status>")
      ? "用 <story_status> 和 </story_status> 包住实际状态内容，勿只写标题。" : "",
    effective.theaterGenerationEnabled !== false && theater?.prompt?.includes("<story_theater>")
      ? "用 <story_theater> 和 </story_theater> 包住小剧场正文，勿只写标题。" : "",
  ].filter(Boolean).join("\n");
}

export type StoryGenerationResult = {
  rawText: string;
  renderedText: string;
  storySummary: string;
  memoryChatAccountId: string | null;
  regexSignature: string;
  parserVersion: number;
  illustration?: StoryIllustration;
  promptMessages: LLMMessage[];
  apiId: string;
  model: string;
  presetName: string;
};

export type StoryPreviewResult = {
  messages: LLMMessage[];
  characterName: string;
  model: string;
  presetName: string;
};

function escapeTagName(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripContextExcludedTags(text: string, excludedTags?: string): string {
  const tags = Array.from(new Set((excludedTags ?? DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS).split(",").map(t => t.trim()).filter(Boolean)));
  if (tags.length === 0) return text;

  const tagAlternation = tags.map(escapeTagName).join("|");
  const rx = new RegExp(`<(${tagAlternation})>[\\s\\S]*?<\\/\\1>`, "gi");
  return text.replace(rx, "").replace(/\n{3,}/g, "\n\n").trim();
}

function toHistoryMessage(message: StoryMessage, contextExcludedTags?: string): ChatMessage {
  return {
    id: message.id,
    sessionId: message.sessionId,
    role: message.contextRole || message.role,
    content: stripContextExcludedTags(message.imageRef && (message.contextRole || message.role) === "user" ? formatStoryImageInput(message.rawContent) : message.rawContent, contextExcludedTags),
    status: "sent",
    createdAt: message.createdAt,
  };
}

function resolveStoryConfigs(characterId: string): {
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  worldBooks: WorldBookConfig[];
  regexSignature: string;
  summaryTag: string;
} {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const bindings = loadBindingConfig();
  const activeSlot = resolveBinding(bindings, characterId, "story");
  if (!activeSlot.apiConfigId) {
    throw new ChatEngineError(`No API Configuration bound for ${character.name}. Please go to Settings -> 绑定管理 -> 剧情 to assign one.`);
  }

  const apiConfig = loadApiConfigs().find((config) => config.id === activeSlot.apiConfigId);
  if (!apiConfig) {
    throw new ChatEngineError(`API Configuration not found for ${character.name}.`);
  }

  const presets = loadPresets();
  let preset = activeSlot.presetId ? presets.find((item) => item.id === activeSlot.presetId) || null : null;
  if (!preset) {
    preset = presets.find((item) => item.builtIn) ?? null;
  }

  const allRegexes = loadRegexes();
  const charBinding = bindings.characterBindings.find((item) => item.characterId === characterId);
  const storyOverrideRegexIds = charBinding?.appOverrides.story?.regexIds;
  const regexIds = storyOverrideRegexIds && storyOverrideRegexIds.length > 0
    ? storyOverrideRegexIds
    : activeSlot.regexIds || [];
  const regexes = regexIds
    .map((id) => allRegexes.find((regex) => regex.id === id))
    .filter(Boolean) as RegexConfig[];

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (activeSlot.worldBookIds || [])
    .map((id) => allWorldBooks.find((worldBook) => worldBook.id === id))
    .filter(Boolean) as WorldBookConfig[];
  const summaryTag = preset?.story_summary_tag?.trim() || "summary";

  return {
    apiConfig,
    preset,
    regexes,
    worldBooks,
    regexSignature: [...regexes.map((regex) => `${regex.id}:${regex.updatedAt}`), `summary:${summaryTag}`].join("|"),
    summaryTag,
  };
}

function mergeParticipantWorldBooks(base: WorldBookConfig[], participantIds?: string[]): WorldBookConfig[] {
  const ids = Array.from(new Set(participantIds || [])).filter(Boolean);
  if (ids.length <= 1) return base;
  const bindings = loadBindingConfig();
  const allWorldBooks = loadWorldBooks();
  const merged = new Map(base.map((book) => [book.id, book]));
  for (const id of ids) {
    const slot = resolveBinding(bindings, id, "story");
    for (const worldBookId of slot.worldBookIds || []) {
      const book = allWorldBooks.find((item) => item.id === worldBookId);
      if (book) merged.set(book.id, book);
    }
  }
  return [...merged.values()];
}

export function getStoryRenderSignature(characterId: string): { regexSignature: string; parserVersion: number; regexes: RegexConfig[] } {
  const { regexSignature, regexes } = resolveStoryConfigs(characterId);
  return {
    regexSignature,
    parserVersion: STORY_PARSER_VERSION,
    regexes,
  };
}

// Prefer the selected branch, including a group whose other members were
// removed. Only fall back to the roster for callers without an owner type.
function storyCast(id: string, history: StoryMessage[], options?: Pick<StoryGenerationOptions, "storyOwnerType" | "participantIds" | "sessionId">) {
  const session = loadStorySessions().find(item => item.id === (history[0]?.sessionId ?? options?.sessionId));
  const ids = options?.participantIds ?? session?.participantIds ?? [id];
  const type = options?.storyOwnerType ?? session?.ownerType;
  const group = type ? type === "group" : ids.some(other => other !== id);
  return { group, ids: group ? ids : [id], session };
}

const RESUME_SCENE = "RESUME SCENE.\n\nReturn to the last established fictional moment.\nContinue from the player's latest contribution,\npreserving character voice, narrative perspective,\nphysical continuity and emotional development.\n\nWrite the next scene directly in natural\nSimplified Chinese, without repeating the opening\nor adding editorial commentary.";

export class StoryTurnError extends Error {
  constructor(message: string, readonly fragment = "", readonly canFinish = false) { super(message); }
}

export async function generateStoryCompletion(
  characterId: string,
  history: StoryMessage[],
  options?: StoryGenerationOptions,
): Promise<StoryGenerationResult> {
  throwIfAborted(options?.signal);
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const { apiConfig, preset: resolvedPreset, regexes, worldBooks, regexSignature, summaryTag } = resolveStoryConfigs(characterId);
  if (history.at(-1)?.imageRef && !apiConfig.enableImageRecognition) {
    throw new ChatEngineError("图片已保存。请为剧情文字 API 开启识图，再重试。");
  }

  const preset = selectStoryPresetPrompts(resolvedPreset, options?.settings?.enabledPresetPromptIds);
  const effectiveFoldTags = options?.sessionFoldTags?.trim() || DEFAULT_STORY_FOLD_TAGS;
  const effectiveContextExcludedTags = options?.sessionContextExcludedTags?.trim() || DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS;
  const cast = storyCast(characterId, history, options);
  const scope = loadChatScope();
  const shelfScope = typeof indexedDB === "undefined" ? null : proseScope(characterId, character.name, cast.session);
  const illustrationSettings = storyIllustrationSettingsForRound(options?.globalSettings?.illustration, options?.round);
  const prepareMessages = async () => {
    const messages = await buildStoryPromptMessages(
      characterId, history, preset, regexes, worldBooks, effectiveContextExcludedTags, cast,
      options?.settings, options?.globalSettings, options?.floatingChatContext,
      options?.storyMemory, options?.retryInstruction, options?.signal,
    );
    throwIfAborted(options?.signal);
    if (illustrationSettings) messages.push(...illustrationRules(illustrationSettings, characterId, cast.ids));
    return messages;
  };
  const llmMessages = await prepareMessages();

  const sourceSession = cast.session;
  const userIdentity = sourceSession?.facingIdentity !== undefined ? sourceSession.facingIdentity : resolveUserIdentity(characterId, "story");
  const macroEngine = new MacroEngine(character.name, userIdentity?.name ?? "用户");
  const prefix = options?.finishFragment;
  const routes = prefix ? [apiConfig] : storyRoutes(apiConfig, loadApiConfigs(), options?.settings?.backupApiIds, Boolean(history.at(-1)?.imageRef));
  const omitted = "think,thinking,reasoning,analysis,story_status,story_theater,summary," + summaryTag;
  const inspect = (text: string) => storyTurnIssue(text, character.name, userIdentity?.name || "");
  const interrupted = (reason: string, raw: string) => {
    const prose = storyProse(raw, summaryTag);
    const fragment = inspect(prose) || looksLikeServiceReply(prose) ? "" : prose;
    return new StoryTurnError(reason, fragment, Boolean(fragment));
  };
  if (prefix && (inspect(prefix) || looksLikeServiceReply(prefix) || storyProse(prefix,summaryTag)!==prefix)) {
    throw new StoryTurnError("这段内容无法直接补全，原文已保留。");
  }
  // Buffer the unfinished paragraph. A packet boundary can fall between a
  // player's name and the dialogue tag, or inside an auxiliary XML section.
  let stream = "", shown = 0, held = false;
  const preview = (delta: string) => {
    if (!options?.onDelta) return;
    stream += delta;
    if (held || !delta.includes("\n")) return;
    const end = stream.lastIndexOf("\n") + 1;
    const block = stream.slice(shown, end);
    if (/<[a-z]/i.test(block) || looksLikeServiceReply(block) || inspect(block)) { held = true; return; }
    shown = end;
    options.onDelta(block);
  };
  let used = apiConfig;
  let plainRoute: ApiConfig | undefined;
  // Keep the route and saved story turns, but refresh permitted live chat
  // before the one correction. The rejected draft never enters history.
  const attempt = async (correction?: string): Promise<StoryGenerationResult> => {
    const resume = correction === RESUME_SCENE;
    const retryRefusal = async (fragment = ""): Promise<StoryGenerationResult> => {
      throwIfAborted(options?.signal);
      const skipped = options?.globalSettings?.retryRefusalOnce === false || loadStoryGlobalSettings().retryRefusalOnce === false;
      if (prefix || correction || skipped) throw new StoryTurnError(
        correction ? "重写后接口仍明确拒绝或未给出剧情，已停止，原剧情保留。" : "接口明确拒绝或返回了说明，未写入剧情。", fragment);
      stream = ""; shown = 0; held = false;
      options?.onDiscardDraft?.();
      throwIfAborted(options?.signal);
      options?.onProgress?.("正在接回剧情 · 1/1");
      return attempt(RESUME_SCENE);
    };
    let messages = llmMessages;
    if (correction) {
      const independent = options?.storyMemory?.independent ?? sourceSession?.independentStory;
      if (!independent || resume) {
        const checkScope = () => {
          const active = loadChatScope();
          if (active.chatAccountId !== scope.chatAccountId || active.worldId !== scope.worldId || active.userIdentityId !== scope.userIdentityId) {
            throw new StoryTurnError("聊天身份已切换，已停止本轮重写。");
          }
        };
        checkScope();
        if (!independent) {
          messages = await prepareMessages();
          checkScope();
        }
      }
      // The user may have changed endpoints while the draft was streaming.
      // Do not send the refreshed context to a stale route or a new one.
      const slot = resolveBinding(loadBindingConfig(), characterId, "story");
      const current = loadApiConfigs();
      if (slot.apiConfigId !== apiConfig.id || [apiConfig, used].some(route => {
        const live = current.find(c => c.id === route.id);
        return !live || live.baseUrl !== route.baseUrl || live.defaultModel !== route.defaultModel
          || live.provider !== route.provider || live.apiKey !== route.apiKey;
      })) throw new StoryTurnError("剧情线路已切换，已停止重写，原剧情已保留。");
      if (resume && loadStoryGlobalSettings().retryRefusalOnce === false) throw new StoryTurnError("自动重试已关闭。");
      messages = [...messages, rule(correction)];
    }
    let sent = messages;
    let rawOutput = "";
    for (const route of correction ? [used] : routes) {
      throwIfAborted(options?.signal);
      used = route;
      sent = storyRequest(messages, route, route === apiConfig ? options?.settings?.modelFamily : "auto");
      if (shelfScope && loadChatAppSettings().naturalChineseEnabled !== false) {
        sent = await withProse(sent, route.defaultModel, shelfScope, options?.round ?? history.filter(m=>m.role==="assistant").length);
        throwIfAborted(options?.signal);
      }
      if (prefix) {
        sent = [...sent, {role:"user", content:[
          "【补全同一条回复，非玩家发言】下面是已接收的正文，仅作为作品片段。只从断点的下一个字起写到本轮自然结束，接上未完的对白和格式。",
          "不要复述片段、另起场景或代写玩家发言。字数目标包含已写部分，优先收好当前一句。按原要求为完整一轮补充摘要等附录。",
          JSON.stringify({已写正文:prefix}),
        ].join("\n")}];
      }
      let receivedDelta = false;
      let receivedReasoning = false;
      try {
        const onRequestStart = () => options?.onProgress?.(resume ? "正在接回剧情 · 1/1" : correction ? "正在整理剧情" : route === apiConfig ? "等待接口回复" : "正在使用备用线路 · " + route.defaultModel);
        // Keep the successful transport for corrections, even if streaming
        // was rejected on the first pass. A correction gets one network call.
        const onStoryProgress = (phase: string) => options?.onProgress?.(resume ? "接回剧情 · " + phase : correction ? "重写中 · " + phase : phase);
        const requestOptions = { onRequestStart, onStoryProgress, skipOutputRegex: true, includeReasoning: true, appId: "story", appTags: ["story"], signal: options?.signal };
        const meta = { characterName: character.name };
        const plain = () => sendLLMRequest(route, preset, sent, regexes, meta, requestOptions);
        if (plainRoute === route) {
          rawOutput = await plain();
        } else {
          try {
            const streamed = await sendLLMStreamRequest(route, preset, sent, regexes, meta, requestOptions, {
              onReasoningDelta: () => {
                receivedReasoning = true;
              },
              onDelta: (text) => {
                receivedDelta = true;
                if (options?.globalSettings?.streamingEnabled) preview(text);
              },
            });
            rawOutput = streamed.content;
          } catch (error) {
            if (prefix || correction || receivedDelta || receivedReasoning || options?.signal?.aborted || !shouldFallbackFromStreamError(error)) throw error;
            plainRoute = route;
            rawOutput = await plain();
          }
        }
        break;
      } catch (error) {
        throwIfAborted(options?.signal);
        if (error instanceof StoryTransportError) {
          if (error.modelRefusal) return retryRefusal();
          throw interrupted(error.message, error.fragment);
        }
        // Retry only an actual HTTP rejection before any output, never a
        // timeout, SSE error, interrupted generation or user cancellation.
        if (correction || receivedDelta || receivedReasoning || options?.signal?.aborted || route === routes.at(-1)
          || !(error instanceof ChatEngineError) || ![429, 503].includes(error.httpStatus ?? 0)) {
          if (!(error instanceof ChatEngineError)) throw error;
          const status = error.httpStatus;
          const reason = status === 429 ? "接口限流（429），请稍后再试。"
            : status === 503 ? "接口暂不可用（503）。"
            : status === 413 ? "本轮输入超过接口容量（413）。"
            : status ? "接口请求失败（HTTP " + status + "）。"
            : /没有解析到|empty content/.test(error.message) ? "接口未返回可读正文。"
            : /Network Error/i.test(error.message) ? "连接失败或接口未返回有效数据。"
            : "接口未能完成回复。";
          throw new StoryTurnError(reason);
        }
      }
    }
    throwIfAborted(options?.signal);
    let storyText = stripStoryIllustrationBlock(rawOutput)
      .replace(/<(\/?)story[-_](status|theater)\s*>/gi, (_, end, tag) => "<" + end + "story_" + tag.toLowerCase() + ">");
    if (prefix) {
      const addition = storyProse(storyText, summaryTag);
      if (!addition || looksLikeServiceReply(addition) || inspect(addition)) throw new StoryTurnError("没有收到可接上的正文，原文已保留。");
      storyText = joinStoryFragment(prefix,storyText,summaryTag);
    }
    const visible = stripContextExcludedTags(storyText, omitted);
    if (!visible.trim()) throw new StoryTurnError("没有收到剧情正文，请重试。");
    if (looksLikeServiceReply(visible)) return retryRefusal(visible);
    if (storyCutOff(storyProse(storyText, summaryTag))) {
      throw interrupted("回复停在半句，已保留收到的片段，未写入剧情。", storyText);
    }
    if (inspect(visible)) {
      if (prefix) throw new StoryTurnError("补全内容替你写了对白，原文已保留。");
      if (correction) throw new StoryTurnError("重写后仍替你写了对白，原剧情已保留。");
      stream = "";
      shown = 0;
      held = false;
      options?.onDiscardDraft?.();
      throwIfAborted(options?.signal);
      try {
        return await attempt("【本轮纠正】不要代写玩家对白。从原情境接着写角色的下一步，到需要玩家开口时停笔。沿用指定格式，略去纠正说明。");
      } catch (error) {
        throwIfAborted(options?.signal);
        if (error instanceof StoryTurnError) throw error;
        throw new StoryTurnError("自动重写未完成，原剧情已保留。");
      }
    }
    const parsed = parseStoryResponse(storyText, regexes, {
      summaryTag,
      foldTags: effectiveFoldTags,
      macroEngine,
      activeTags: ["story"],
    });
    if (stream.length > shown) options?.onDelta?.(stream.slice(shown));
    return {
      rawText: parsed.rawText,
      renderedText: parsed.renderedText,
      storySummary: parsed.summaryText,
      memoryChatAccountId: scope.chatAccountId ?? null,
      regexSignature,
      parserVersion: STORY_PARSER_VERSION,
      illustration: illustrationSettings ? readStoryIllustration(rawOutput, illustrationSettings, characterId, cast.ids, cast.group ? "group" : "single") : undefined,
      promptMessages: sent,
      model: used.defaultModel,
      apiId: used.id,
      presetName: preset?.name || "默认预设",
    };
  };
  return attempt();
}

async function buildStoryPromptMessages(
  characterId: string,
  history: StoryMessage[],
  preset: PresetConfig | null,
  regexes: RegexConfig[],
  worldBooks: WorldBookConfig[],
  contextExcludedTags: string,
  cast: ReturnType<typeof storyCast>,
  settings?: StoryCharacterSettings,
  globalSettings?: StoryGlobalSettings,
  floatingChatContext?: StoryGenerationOptions["floatingChatContext"],
  storyMemory?: StoryGenerationOptions["storyMemory"],
  retryInstruction?: string,
  signal?: AbortSignal,
): Promise<LLMMessage[]> {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const { group: isEnsemble, session: sourceSession, ids: participantIds } = cast;
  const userIdentity = sourceSession?.facingIdentity !== undefined ? sourceSession.facingIdentity : resolveUserIdentity(characterId, "story");
  const allCharacters = loadCharacters();
  const participantCharacters = Array.from(new Set([characterId, ...(participantIds || [])]))
    .map((id) => allCharacters.find((item) => item.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  const effectiveWorldBooks = mergeParticipantWorldBooks(worldBooks, participantCharacters.map((item) => item.id));
  const historyMessages = history.map((message) => toHistoryMessage(message, contextExcludedTags));
  const memConfig = loadMemoryConfig();
  const independent = storyMemory?.independent ?? sourceSession?.independentStory ?? false;
  const openingSnapshot = independent ? storyMemory?.openingRecentMemory ?? sourceSession?.openingRecentMemory : undefined;
  const openingText = openingSnapshot ? (await import("./opening-recent-memory")).openingRecentMemoryText(openingSnapshot, characterId) : "";
  const timeAware = globalSettings?.timeAware !== false;
  const afterTimestamp = storyMemory?.inheritRecentMemory === false ? storyMemory.startedAt : undefined;
  const { chatAccountId } = loadChatScope();
  const prepareContext = async (id: string, userName: string) => {
    const timeline = await loadNativeTimelineAsync(id, { appId: "story", chatAccountId, userName, afterTimestamp, timeAware, signal });
    throwIfAborted(signal);
    return prepareShortTermContext(id, "story", { chatAccountId, userName, history: historyMessages, afterTimestamp, timeAware, timeline,
      tokenBudget: 24_000, preserveLatestHistory: true });
  };
  const context = independent
    ? {
      recentBlocks: openingText ? [{ tag: "opening_recent_memory", content: openingText }] : [],
      truncatedHistory: historyMessages,
      wbActivationContext: [openingText, ...historyMessages.slice(-10).map((message) => message.content)].filter(Boolean).join("\n"),
      // Chronological assembly consumes this complete list, including current-session history.
      unifiedRecentItems: openingText ? [
        { kind: "event" as const, timestamp: openingSnapshot!.capturedAt, sourceApp: "story" as const, sourceTag: "opening_recent_memory", text: openingText },
        ...historyMessages.map((message, historyIndex) => ({ kind: "history" as const, timestamp: message.createdAt, historyIndex })),
      ] : [],
    }
    : await prepareContext(characterId, userIdentity?.name ?? "用户");
  const { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems } = context;

  let memories: Awaited<ReturnType<typeof retrieveMemoriesForPrompt>> | null = null;
  let coreMemories: Awaited<ReturnType<typeof retrieveCoreMemoriesForPrompt>> | null = null;
  if (!independent) {
    [memories, coreMemories] = await Promise.all([
      retrieveMemoriesForPrompt(characterId, wbActivationContext, memConfig).catch(() => null),
      retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null),
    ]);
    throwIfAborted(signal);
  }

  const now = new Date();

  const messages = assemblePromptPayload({
    character,
    history: truncatedHistory,
    preset,
    worldBooks: effectiveWorldBooks,
    regexes,
    userIdentity,
    appId: "story",
    scheduleSummary: independent || isEnsemble ? undefined : buildCalendarScheduleMarker("character", characterId, getWeekStartIso(now)),
    currentSchedule: independent || isEnsemble ? undefined : getCurrentCalendarScheduleForPrompt("character", characterId, now),
    coreMemories: !isEnsemble && coreMemories ? formatCoreMemories(coreMemories) : "",
    longTermMemories: !isEnsemble && memories ? formatLongTermMemories(memories) : "",
    worldBookActivationContext: wbActivationContext,
    recentBlocks: isEnsemble ? [] : recentBlocks,
    unifiedRecentItems: isEnsemble ? [] : unifiedRecentItems,
    timeAware,
    characterRelations: independent || isEnsemble ? null : undefined,
    dwellingContext: independent || isEnsemble ? null : undefined,
  });
  if (independent && openingSnapshot) messages.push({ role: "system", _debugMeta: { marker: "story-state" }, content: "本次是独立剧情。开场参考记忆仅来自创建时保存的最近记忆，不代表本次剧情会写入角色记忆；之后的独立剧情只在本会话内延续，不补入新的外部经历。" });
  // Keep the newest plot state even when older full prose no longer fits the
  // transport budget. Never rewrite or delete the saved story messages.
  const latestSummary = [...history].reverse().find(message => message.role === "assistant")?.storySummary;
  if (latestSummary?.trim()) messages.push({ role: "system", _debugMeta: { marker: "story-state" }, content: `# 最近剧情状态\n这是本线最近保存的摘要。后续聊天、剧情动作和用户新输入优先，已完成的约定不要重复演一遍。\n${latestSummary.trim()}` });
  const shownImage = history.at(-1);
  if (shownImage?.role === "user" && shownImage.imageRef) {
    const url = await loadShownImageDataUrl(shownImage.imageRef);
    if (!url) throw new ChatEngineError("无法读取这张图片，请重新选择。");
    const index = messages.map(message => message.role).lastIndexOf("user");
    const previous = messages[index]?.content;
    const text = typeof previous === "string" ? previous : shownImage.rawContent;
    const turn: LLMMessage = { role: "user", content: [
      { type: "text", text: `${STORY_REFERENCE_IMAGE_CONTEXT}\n${formatStoryImageInput(text)}` },
      { type: "image_url", image_url: { url, detail: "auto" } },
    ] };
    if (index < 0) messages.push(turn);
    else messages[index] = turn;
  }
  const settingsPrompt = buildStorySettingsPrompt(settings, userIdentity?.name ?? "用户", globalSettings, now);
  if (isEnsemble) {
    const participantContexts = await Promise.all(participantCharacters.map(async (item) => {
      const identity = resolveUserIdentity(item.id, "story");
      if (independent) {
        return { item, identity, recent: openingSnapshot ? (await import("./opening-recent-memory")).openingRecentMemoryText(openingSnapshot, item.id) : "", core: "", longTerm: "", schedule: "", relations: "" };
      }
      const localContext = item.id === characterId
        ? context
        : await prepareContext(item.id, identity?.name ?? userIdentity?.name ?? "用户");
      const [localLongTerm, localCore] = item.id === characterId
        ? [memories, coreMemories]
        : await Promise.all([
          retrieveMemoriesForPrompt(item.id, localContext.wbActivationContext, memConfig).catch(() => null),
          retrieveCoreMemoriesForPrompt(item.id, memConfig).catch(() => null),
        ]);
      const recent = localContext.recentBlocks
        .filter((block) => Boolean(block.content.trim()))
        .map((block) => `<${block.tag}>\n${block.content.trim()}\n</${block.tag}>`)
        .join("\n");
      const schedule = [
        buildCalendarScheduleMarker("character", item.id, getWeekStartIso(now)),
        getCurrentCalendarScheduleForPrompt("character", item.id, now),
      ].filter(Boolean).join("\n");
      return {
        item,
        identity,
        recent,
        core: localCore ? formatCoreMemories(localCore) : "",
        longTerm: localLongTerm ? formatLongTermMemories(localLongTerm) : "",
        schedule,
        relations: formatCharacterRelationsForPrompt(item.id),
      };
    }));
    const roster = participantContexts.map(({ item, recent, core, longTerm, schedule, relations }, index) => [
      `## 角色 ${index + 1}：${item.name}`,
      `完整人设：${item.persona?.trim() || "（未填写）"}`,
      item.personality?.trim() ? `性格：${item.personality.trim()}` : "",
      item.briefPersona?.trim() ? `关系简介：${item.briefPersona.trim()}` : "",
      schedule ? `当前日程：\n${schedule}` : "",
      relations ? `关系网：\n${relations}` : "",
      core ? `核心记忆：\n${core}` : "",
      longTerm ? `长期记忆：\n${longTerm}` : "",
      recent ? `近期事件：\n${recent}` : "",
    ].filter(Boolean).join("\n")).join("\n\n");
    messages.push({
      role: "system",
      _debugMeta: { marker: "story-state" },
      content: `# 最高优先级：多人群像剧情\n这是平等的多人群像故事，不存在默认主角。API 绑定所使用的第一个角色仅是技术入口，不代表叙事中心。\n\n${roster}\n\n强制叙事规则：\n- 使用中立的第三人称旁白推进整体场景；旁白不得自称“我”。\n- “我”只能出现在某个角色真正说出口的第一人称对白中，且必须能明确判断说话者。\n- 根据现场语境，让每个在场角色都有符合人设的观察、动作、反应或对白；不要求机械轮流说话，但不得长期由一个角色垄断叙事。\n- 不得把多人合并成同一个人格，不得让第一个角色替其他人思考，也不要替用户决定心理或行动。`,
    });
  }
  if (independent) {
    messages.push({ role: "system", _debugMeta: { marker: "story-rules" }, content: `# 独立剧情隔离规则\n本分线只使用角色基础设定、已绑定世界书${openingSnapshot ? "、用户允许的开场最近记忆快照" : ""}和本分线内已经发生的内容。${openingSnapshot ? "开场快照是唯一允许的外部经历参考，不补入创建之后的新记忆。" : "不得读取或推断角色短期记忆。"}不得额外读取核心记忆、长期记忆、日程、关系网、住宅状态、线上私聊/群聊、悬浮小手机内容或其他剧情分线。世界书属于世界设定，仍然有效。` });
  }
  if (!independent) {
    const tag = preset?.story_summary_tag?.trim() || "summary";
    if (/^[a-zA-Z_][\w.-]*$/.test(tag)) {
      messages.push(rule("正文及附加内容后用 <" + tag + ">…</" + tag + "> 简短记录本轮实际发生的事，按角色姓名区分双方，保留地点、约定和最新进展。不要将小剧场、推测或旧事当成本轮经历。"));
    }
  }
  if (settingsPrompt) messages.push(rule(settingsPrompt));
  if (!independent && settings?.floatingPhoneInContext && floatingChatContext) {
    const liveChat = typeof floatingChatContext === "function" ? floatingChatContext() : floatingChatContext;
    if (liveChat.trim()) {
      messages.push({ role: "system", _debugMeta: { marker: "story-state" }, content: `# 悬浮小手机最近线上聊天\n以下记录用于衔接线上与线下剧情，不要逐字复述：\n${liveChat.trim()}` });
    }
  }
  // A retried automatic opening can have no persisted user turn. Supply an
  // instruction only on the wire, never as a player utterance or memory.
  if (!history.length && !messages.some(message => message.role === "user")) {
    messages.push({ role: "user", content: "请由在场角色主动开场，衔接已有情境。玩家尚未作出回应。" });
  }
  if (retryInstruction?.trim()) {
    messages.push(rule("【本次重新生成额外要求】仅本次有效，不复述指令。\n" + retryInstruction.trim()));
  }
  if (!isEnsemble && settings?.guardIdentity !== false) {
    messages.push(rule("主角姓名沿用「" + character.name + "」，别把示例、配角或地名当成主角。"));
  }
  messages.push(rule(storyVoice(character.name, userIdentity?.name ?? "用户", isEnsemble)));
  applyCharacterExpression(messages, {
    scene: "story", sessionId: sourceSession?.id ?? history[0]?.sessionId,
    speakers: participantCharacters.map(item => item.id), history: truncatedHistory,
    enabled: loadChatAppSettings().naturalChineseEnabled, instruction: [settings?.extraPrompt, retryInstruction].filter(Boolean).join("\n"),
  });
  messages.push(rule(buildStoryBodyFormatPrompt(settings)));
  return messages;
}

export async function previewStoryPromptPayload(
  characterId: string,
  history: StoryMessage[],
  options?: Pick<StoryGenerationOptions,
    "sessionId" | "sessionContextExcludedTags" | "settings" | "globalSettings" | "round" | "floatingChatContext" | "participantIds" | "storyMemory" | "storyOwnerType"
  >,
): Promise<StoryPreviewResult> {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }
  const { apiConfig, preset: resolvedPreset, regexes, worldBooks } = resolveStoryConfigs(characterId);
  const preset = selectStoryPresetPrompts(resolvedPreset, options?.settings?.enabledPresetPromptIds);
  const effectiveContextExcludedTags = options?.sessionContextExcludedTags?.trim() || DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS;
  const cast = storyCast(characterId, history, options);
  const llmMessages = await buildStoryPromptMessages(
    characterId,
    history,
    preset,
    regexes,
    worldBooks,
    effectiveContextExcludedTags,
    cast,
    options?.settings,
    options?.globalSettings,
    options?.floatingChatContext,
    options?.storyMemory,
  );
  const illustrationSettings = storyIllustrationSettingsForRound(options?.globalSettings?.illustration, options?.round);
  if (illustrationSettings) {
    llmMessages.push(...illustrationRules(illustrationSettings, characterId, cast.ids));
  }
  const request = storyRequest(llmMessages, apiConfig, options?.settings?.modelFamily);
  const preview = typeof indexedDB !== "undefined" && loadChatAppSettings().naturalChineseEnabled !== false
    ? await withProse(request, apiConfig.defaultModel, proseScope(characterId,character.name,cast.session), options?.round ?? history.filter(m=>m.role==="assistant").length)
    : request;
  return {
    messages: previewMessagesForApi(apiConfig, preset, preview),
    characterName: character.name,
    model: apiConfig.defaultModel,
    presetName: preset?.name || "默认预设",
  };
}

export function rebuildStorySessionRenderCache(characterId: string, sessionId: string, options?: { sessionFoldTags?: string; visible?: StoryMessage[] }): StoryMessage[] {
  const { regexSignature, parserVersion } = getStoryRenderSignature(characterId);
  const { regexes, summaryTag } = resolveStoryConfigs(characterId);
  const effectiveFoldTags = options?.sessionFoldTags?.trim() || DEFAULT_STORY_FOLD_TAGS;

  const character = loadCharacters().find((c) => c.id === characterId);
  const sourceSession=loadStorySessions().find(item=>item.id===sessionId);
  const userIdentity=sourceSession?.facingIdentity!==undefined?sourceSession.facingIdentity:resolveUserIdentity(characterId,"story");
  const macroEngine = new MacroEngine(character?.name ?? "", userIdentity?.name ?? "用户");

  const updates = new Map<StoryMessage, StoryMessage>();
  for (const message of options?.visible ?? loadStoryMessages(sessionId)) {
    if (message.role !== "assistant") continue;
    if (options?.visible && message.renderedContent != null && message.regexSignature === regexSignature && message.parserVersion === parserVersion) continue;
    const parsed = parseStoryResponse(message.rawContent, regexes, {
      summaryTag,
      foldTags: effectiveFoldTags,
      macroEngine,
      activeTags: ["story"],
    });
    updates.set(message, {
      ...message,
      renderedContent: parsed.renderedText,
      storySummary: parsed.summaryText || message.storySummary,
      regexSignature,
      parserVersion,
    });
  }
  return updateStoryRenderCache(sessionId, updates);
}
