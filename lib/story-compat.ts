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

// Old narrator/userPerspective fields remain round-trippable. Interactive
// story mode owns the viewpoint even when an old example uses a different one.
export function storyVoice(name: string, user: string, group: boolean) {
  return [
    group
      ? "【多人剧情】正文旁白用第三人称，以姓名或“他”区分在场角色。只有角色对白能以“我”自称。"
      : "【单人剧情】角色「" + name + "」从首句起用第一人称“我”叙述动作、观察与心声。不要用姓名或“他”代指自己。配角出现也不切换视角。",
    "正文里玩家「" + user + "」始终是第二人称“你”。玩家输入中的“我”属于玩家。对白中允许角色自然称呼对方。",
    "开场、续写和重试都遵守以上分工。旧稿、文风、重试指令、摘要与范例只供参考，冲突时以本轮分工为准。直接落笔，不写姓名标题或场景脚本。",
    "只推进角色和环境。承接玩家已经明确给出的事实，不替玩家写对白、动作、心理、身体反应、沉默或选择，不把猜测当事实。写到需要玩家回应的地方就停，不为凑字数越过这一步。摘要和附记也不虚构玩家回应。",
    "按时间承接最近聊天和本线剧情。输出前逐段检查叙述人称与每句对白的归属，发现越界就先自行重写，仅输出成稿和要求的区块。",
  ].join("\n");
}

// Examine Chinese narrative subjects, never replace pronouns in prose or dialogue.
export function storyTurnIssue(body: string, lead: string, player: string, group: boolean) {
  const text = body.replace(/\r/g, "").replace(/[*~]/g, "")
    .replace(/「[^」]*」|『[^』]*』|“[^”]*”|‘[^’]*’|"[^"\n]*"/gu, "□")
    .replace(/(?:<|【|\[)场景[：:]/g, "。").replace(/[ \t　]+/g, "");
  const name = player && player !== lead && !/^(我|你|他|她|TA)$/.test(player.trim()) ? player.replace(/\s/g, "") : "";
  const actor = lead && !/^(我|你|他|她|TA)$/.test(lead.trim()) ? lead.replace(/\s/g, "") : "";
  // A spoken request inside quotes is not an action taken by the listener.
  const speaker = /^(?:说(?:道|了句|着)?|问(?:道|我)?|道(?=[:：□])|回答|答应|答道|应道|应了|回应|回道|回了|回了一句|低喃|呢喃|嘟囔|嘀咕|嗫嚅|反驳|开口|喊|叫|轻声|低声|喃喃|小声|哼|笑道|骂|打断|补充|解释|抱怨|撒娇)(?!的|过|得|什么|起|要是|话|完的)/;
  const emotion = /^(?:点(?:了点|点|了|着)?头|摇(?:了摇|摇|了|着)?头|点了点下巴|轻轻应|应声|应下|噗嗤|忙道|笑弯|笑意|破涕|一愣|一怔|一颤|一惊|一笑|害羞|不满地|恍然|被.{1,8}(?:逗乐|逗笑|吓了|吓到|惊醒|感动)|心里[却又才猛]|的心(?:里|头|底|跳|口)(?:一|想|微|涌|加|猛|泛|发|漏|乱)|想道|想着|心道|心中暗|颔首|答应|拒绝|同意|选择|决定|默认了|应了|嗯了|红了脸|脸(?:颊|色)?(?:一红|红|发烫|变了)|耳(?:尖|根)红|眼(?:眶|睛)(?:一红|湿|亮)|心(?:里|头|底|中|跳|想|口)(?:一|想|暗|忽|微|涌|加|泛|发|有|很|竟|顿|都|乱|猛|跳|漏|软|甜|酸|却|是))/;
  const reaction = /^(?:暗想|心想|感到|觉得|意识到|明白了|忍不住|不由得|没忍住|下意识|想了想|犹豫|愣|怔|笑(?:了|着|出|起)|哭了|抿|眨|咬(?:住|了)|皱|蹙|嘟起|缩|颤|打了个|打了一个|倒吸|轻哼|闷哼|轻笑|叹了|深吸|闭(?:上|了)|睁(?:开|了)|沉默|没有回答|没说话|没有说话|没(?:有)?(?:拒绝|躲开|回应|接话|出声)|(?:的)?(?:身体|身子|手指|指尖|呼吸|睫毛|嘴角|眼泪|脸颊|耳尖|心跳)(?:微|一|轻|猛|颤|抖|弯|上扬|落|红|加快|急促|停|僵|乱|漏))/;
  const reacts = (s: string) => emotion.test(s) || reaction.test(s);
  const move = /^(?:接(?:过|住|了)|喝(?:了|下|完)|抿了|咽下|端起|捧起|拿(?:起|过|了)|放下|接话|接道|扯|仰(?:起|头)|把头|顺势|乖巧地|张(?:开|了)|撅|搂|埋进|埋在|窝在|捏(?:住|了)|抚上|踢了|捂住|试图|拨开|拉住|拉了|伸(?:出|手|了)|握(?:紧|住)|推开|推了|抓住|抱(?:住|紧|了)|搂住|环住|靠(?:近|进|在|了|向)|凑|扑|钻|蹭|亲(?:了|上)|吻|踮|挪|转(?:过|开|身|头)|别过|抬(?:起|头|眼|眸|手|了)|低(?:下|头|垂)|垂(?:下|眸)|望(?:着|向)|看(?:了|着|向)|回头|站起|坐(?:起|下)|起身|走(?:到|进|出|了|向|近)|退了|跑(?:过|向)|迈|躲|攥|把|将)/;
  const acts = /^(?:是|在|听|忍不住|心|不|一直|已经|注意到|跟|作|有|先|正|刚|还是|端|捧|拿|放|把|将|用|推|拉|开|敲|进|走|来到|来|从|朝|往|停|抬|垂|伸|收|靠|俯|弯|转|回|看|盯|望|低|想|坐|站|笑|握|摸|抚|搂|抱|蹲|蹙|皱|掀|轻|侧|递|凑|点|摇|问|说|听|叹|扶|替|给|帮|吻|正|又|没|也|被|手里|手中|的(?:手|目光|声音|指|掌|眼|唇|嘴角|视线|脸|呼吸|下巴|眉|心))/;
  const trim = (s: string) => s.replace(/^(?:(?:这才|只得|便又|忙不迭|本能地|不自觉|不由自主|很快|顿时|一边|却|也|就|又|便|才|先|还|随即|终于|连忙|赶紧|只好|突然|忽然|立刻|缓缓|慢慢|轻轻|微微|有些|似乎|果然|乖乖|不禁|低声|轻声|小声|红着脸|带着哭腔|软软|怯怯|轻声地|悄悄)(?:地)?){1,5}/, "");
  const addressesPlayer = text.includes("你");
  let first = false, third = 0, she = 0;
  for (let bit of text.split(/[。！？!?；;，,\n…—]/u)) {
    bit = bit.replace(/^[#>（(\[【]+/, "");
    const quoted = bit.startsWith("□");
    bit = bit.replace(/^□[：:]?/, "").replace(/^(?:这时|那一刻|此时|于是|随后|接着|下一秒|说完|话音刚落|说着|这回|而)(?=[你我他她])/, "");
    if (!bit) continue;
    if (/^(?:用户|玩家|user|human|你|\{\{user\}\})[】\]]?[:：]/i.test(bit)) return "player";
    const named = name && bit.startsWith(name) && bit.slice(name.length, name.length+1) !== "们";
    const subject = named ? name : /^[你她]/.test(bit) ? bit[0] : "";
    if (subject) {
      const after = bit.slice(subject.length);
      const s = trim(after);
      const attributed = /^[】\]]?[：:]□/.test(after) || /^.{0,16}(?:说|问|喊|答|道|回|哼|低语|嘟囔|开口|吐出|吐字|喃喃|出声|呢喃|叫).{0,6}[：:]?□/.test(after);
      if (subject !== "她" && (attributed || (named && /^[】\]]?[：:]/.test(after)) ||
          speaker.test(s) || (quoted && /^(?:小声|轻声|低声|笑着)/.test(after)) ||
          reacts(s) || move.test(s) || /^(?:的)?(?:声音|回答|回应|话音).{0,10}□/.test(after))) return "player";
      if (subject === "她") {
        if (attributed || speaker.test(s) || reacts(s) || move.test(s)) she += 2;
        else if (acts.test(s)) she++;
      }
      if (named && (acts.test(s) || /^的(?:脸|手|头|心|呼吸|唇|眼|声音)/.test(s))) return "view";
    }
    // An embedded response can be attributed even after a lead-in.
    const observed = /(?:看见|看着|看到|听见|听到|发觉|发现|察觉到|只见|只听|等到|直到)你(.+)/.exec(bit);
    if (observed && (reacts(trim(observed[1])) || /^(?:接过|点头|开口|答道|回道|回答|说[：:□])/.test(trim(observed[1])))) return "player";
    if (actor && !group && bit.startsWith(actor)) {
      const rest = bit.slice(actor.length);
      if ((!rest && text.startsWith(actor + "\n")) || acts.test(trim(rest)) || /^[：:□]/.test(rest)) return "view";
    }
    if (bit.startsWith("我") && !bit.startsWith("我们")) {
      first = true;
      if (group && (acts.test(trim(bit.slice(1))) || move.test(trim(bit.slice(1))))) return "view";
    }
    if (bit.startsWith("他") && !bit.startsWith("他们") && !/^他(?:问我|对我|让我|给我|跟我|向我|告诉我|替我|把我)/.test(bit) && acts.test(trim(bit.slice(1)))) third++;
    if (!addressesPlayer && /(?:看向|看着|望向|望着|看了看|抱住|搂住|递给|伸手把|低头看|对着|贴了贴|替|拉起|把)她/.test(bit)) she += 2;
    if (name && ["看见","望着","看着","看向","把","对","给","替","抱住","搂住","拉住","伸手把"].some(v=>bit.includes(v+name))) return "view";
  }
  if ((!group && ((!first && third > 0) || third > 1)) || (!addressesPlayer && she > 1)) return "view";
  return "";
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
