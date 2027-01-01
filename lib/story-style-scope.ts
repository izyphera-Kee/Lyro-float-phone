import { loadChatScope } from "./chat-scope-storage";
import type { StorySession } from "./story-storage";
import { styleShelf } from "./story-style-shelf";

export function proseScope(id: string, name: string, session?: StorySession | null) {
  const keyOf = () => {
    const s = loadChatScope();
    return JSON.stringify(["float", s.worldId, s.chatAccountId, s.userIdentityId,
      session?.facingIdentity?.id, session?.ownerType === "group" ? ["group",session.ownerId || session.id] : ["single",id],
      session?.independentStory ? session.id : null]);
  };
  const key = keyOf();
  return {key, name, valid: () => keyOf() === key};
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
