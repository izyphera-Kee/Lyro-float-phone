import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { buildProviderRequest, parseProviderResponse } from "./llm-provider-adapter";
import { fetchLlmPayload } from "./llm-http";
import { loadChatScope } from "./chat-scope-storage";
import type { StorySession } from "./story-storage";
import { styleShelf } from "./story-style-shelf";

import { shelf96 } from "./isline-shelf";
import { createStyleSync } from "./story-style-sync";

if(typeof window!=="undefined")styleShelf.connect(createStyleSync(shelf96()));

export function proseScope(id: string, name: string, session?: StorySession | null) {
  const keyOf = () => {
    const s = loadChatScope();
    return JSON.stringify(["float", s.worldId, s.chatAccountId, s.userIdentityId,
      session?.facingIdentity?.id, session?.ownerType === "group" ? ["group",session.ownerId || session.id] : ["single",id],
      session?.independentStory ? session.id : null]);
  };
  const key = keyOf();
  const valid = () => keyOf() === key;
  // Resolve the active story route only when the user asks to analyze.
  // Use the provider transport without history, plugins, prompt logs or retries.
  const route = () => {
    const current = () => {
      const slot = resolveBinding(loadBindingConfig(),id,"story");
      return loadApiConfigs().find(api => api.id === slot.apiConfigId);
    };
    const api = current();
    if (!api?.apiKey || !api.defaultModel) return;
    const check = (ctrl:AbortController) => {
      const live = current();
      if (!valid() || ctrl.signal.aborted || live?.id !== api.id ||
          live.defaultModel !== api.defaultModel || live.baseUrl !== api.baseUrl ||
          live.provider !== api.provider || live.apiKey !== api.apiKey) throw Error("剧情线路已变化。");
    };
    return { model:api.defaultModel, async run(instructions:string,text:string,ctrl:AbortController) {
      check(ctrl);
      const req = buildProviderRequest(api,null,[
        {role:"system",content:instructions},{role:"user",content:text}
      ],{stream:false,maxTokens:512});
      const res = await fetchLlmPayload(req,{signal:ctrl.signal});
      if (!res.ok) throw Error("提炼失败。");
      const data = await res.json();
      check(ctrl);
      return parseProviderResponse(req.providerKind,data).content;
    }};
  };
  const [,world,account]=JSON.parse(key);
  return {key, name, valid, route, commonKey:JSON.stringify(["float-style-global/1",world,account])};
}

export async function withProse<T extends {role: string; content: unknown}>(
  messages: T[], model: string, scope: ReturnType<typeof proseScope>, turn: number,
) {
  if (!styleShelf.hydrogen(model)) return messages;
  const lines = messages.filter(m => m.role === "assistant" || m.role === "user").slice(-2)
    .map(m => typeof m.content === "string" ? m.content : Array.isArray(m.content) ?
      m.content.filter(v => v?.type === "text").map(v => v.text).join(" ") : "");
  const hint = await styleShelf.hint(scope, model, lines.at(-2) || "", lines.at(-1) || "", turn);
  if (!scope.valid()) throw Error("已切换身份，请在当前剧情重新发送。");
  if (!hint) return messages;
  const i = messages.findIndex(m => m.role === "system" && typeof m.content === "string");
  if (i < 0) return [{role:"system", content:hint} as T,...messages];
  return messages.map((m,n) => n===i ? {...m,content:String(m.content)+"\n"+hint} : m);
}
