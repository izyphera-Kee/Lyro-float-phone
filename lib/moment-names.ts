import { pinyin } from "pinyin-pro";

// Reading similarity is evidence about spelling only. Never grant a character ID,
// permission to speak, or access to a different circle based on how a name sounds.
const norm = (s: string) => s.normalize("NFKC").replace(/[\s@＠\u200b-\u200d\ufeff]/g, "").toLowerCase();
const readings = new Map<string,string>();
function sound(s: string) {
    if (!/^[\u4e00-\u9fff]{2,6}$/.test(s)) return "";
    if (readings.size >= 4096) readings.clear();
    if (!readings.has(s)) readings.set(s,pinyin(s, {toneType:"none", type:"array"}).join("/"));
    return readings.get(s)!;
}

export const spellingRule = "已有姓名、昵称逐字沿用原字，包括姓氏和小名。不要用同音字、生僻字、近音或拆字另造一个人。名字不确定可以略过。";

export function momentNames(reserved: string[], known: string[], sources: string[] = []) {
    const blocked = new Set(reserved.map(norm));
    const blockedSounds = new Set([...blocked].map(sound).filter(Boolean));
    const exact = new Map<string,string>();
    const labeled = new Set<string>();
    const forms = new Map<string,Set<string>>();
    function index(name: string) {
        const key = norm(name), reading = sound(key);
        if (!reading) return;
        const bucket = forms.get(reading) ?? new Set<string>();
        bucket.add(name);
        forms.set(reading,bucket);
    }
    for (const name of known) {
        if (name) { exact.set(norm(name),name); index(name); }
    }
    // Names next to relationship labels, headings and delimited list items.
    // Do not index every possible substring of a bio or a book.
    let budget = 64000;
    for (const text of sources) {
        if (!budget) break;
        if (!text || typeof text!=="string") continue;
        const chunk = text.slice(0,Math.min(budget,24000));
        budget -= chunk.length;
        for (const match of chunk.matchAll(/(?:姓名|昵称|朋友|同事|发小|同学|助理|经纪人|队友|闺蜜|好友|名叫|叫作|叫做|叫)[是叫：:\s「“]{0,8}([\u4e00-\u9fff]{2,6}?)(?=$|[\s，、,。；;：:（(）)」”】《》]|是|负责|担任)/gu)) {
            labeled.add(match[1]);
            index(match[1]);
        }
        for (const match of chunk.matchAll(/(?:^|[、\n，,；;：:“「【（(《])\s*([\u4e00-\u9fff]{2,6}?)(?=$|[、：:（(）)」”】《》]|是|负责|担任)/gu)) index(match[1]);
    }
    function spelling(input: string) {
        const key = norm(input);
        const saved = exact.get(key);
        if (saved) return saved;
        const candidates = forms.get(sound(key));
        if (candidates?.size !== 1) return input;
        const [candidate] = candidates;
        // A short ordinary word can easily sound like an unrelated nickname.
        if (key.length === 2 && !labeled.has(candidate) && !exact.has(norm(candidate)) && ![...key].some((v,i)=>candidate[i]===v)) return input;
        return candidate;
    }
    function guest(input: string) {
        const name = spelling(input), key = norm(name);
        if (!exact.has(key) && (forms.get(sound(key))?.size ?? 0)>1 && !forms.get(sound(key))?.has(name)) return "";
        if (!key || blocked.has(key) || blockedSounds.has(sound(key)) || /^(?:p\d+|new\d+|npc|我|玩家|用户|本人)$/.test(key)) return "";
        return name;
    }
    function reply(input: string) {
        // Never turn a homophone into an address for a player or a real contact.
        if (blocked.has(norm(input))) return input;
        const name = spelling(input);
        return blocked.has(norm(name)) ? input : name;
    }
    return { spelling, guest, reply };
}
