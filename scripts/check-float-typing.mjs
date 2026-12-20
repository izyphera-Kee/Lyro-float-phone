// Run with node scripts/check-float-typing.mjs. No real storage, network or image reads.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = mkdtempSync(join(tmpdir(),"float-typing-"));
process.on("exit", () => rmSync(out,{force:true,recursive:true}));
const tsc = join(root,"node_modules/typescript/bin/tsc");
const major = Number(JSON.parse(readFileSync(join(root,"node_modules/typescript/package.json"))).version.split(".")[0]);
execFileSync(process.execPath, [tsc, ...(major >= 6 ? ["--ignoreConfig"] : []), "--noCheck", "--noResolve",
  "--target","es2022", "--module","commonjs", "--jsx","react-jsx", "--rootDir",".", "--outDir",out,
  "lib/float-temporary.ts","lib/custom-sticker-storage.ts","components/chat/sticker-search-suggest.tsx"],
  {cwd:root,stdio:"inherit"});

const data = new Map();
const packsKey = "ai_phone_sticker_packs_v1", rolesKey = "ai_phone_sticker_assign_v1";
let parses = 0;
const deps = {
  "./theme-storage": {}, "@/lib/theme-storage": {},
  "./kv-db": { registerKvMigration() {}, kvGet: key => data.get(key) ?? null },
  "@/lib/sticker-data": { STICKER_PACKS: [{ stickers: [{ name: "测试", emoji: "⭐" }] }] },
  react: { useMemo: fn => fn(), useEffect() {}, useState: () => [query, () => {}] },
  "react/jsx-runtime": { jsx: (_, props) => props, jsxs: (_, props) => props },
};
let query = "";
function load(path, extra = "") {
  const outputText = readFileSync(join(out,path.replace(/\.tsx?$/, ".js")),"utf8")+extra;
  const exports = {};
  runInNewContext(outputText, {
    exports, window: {}, require: id => { assert.ok(Object.hasOwn(deps,id),id); return deps[id]; },
    JSON: { stringify: JSON.stringify, parse(raw) {
      if (raw === data.get(packsKey)) parses++;
      return JSON.parse(raw);
    }},
  });
  return exports;
}
const cache = deps["@/lib/float-temporary"] = load("lib/float-temporary.ts");
deps["@/lib/custom-sticker-storage"] = load("lib/custom-sticker-storage.ts");
const ui = load("components/chat/sticker-search-suggest.tsx", "\nexports.stickerIndex = stickerIndex;");
const packs = Array.from({length:60}, (_,i)=>({id:"p"+i, stickers:Array.from({length:200},(_,j)=>({
  id:i+"-"+j, name:"测试"+i+"号"+j, assetId:"a"+i+"-"+j,
}))}));
data.set(packsKey, JSON.stringify(packs));
data.set(rolesKey, JSON.stringify({p1:["a"],p2:["b"]}));
assert.equal(ui.stickerIndex(["none"]).length,1);
assert.equal(parses,0);
for(let i=0;i<32;i++) {
  query = "测试"+i;
  ui.StickerSearchSuggest({query,characterIds:["a"]});
}
assert.equal(parses,1);
assert.equal(ui.stickerIndex(["a"])[0].item.key,"custom:p1:1-0");
assert.equal(ui.stickerIndex(["b"])[0].item.key,"custom:p2:2-0");
assert.equal(ui.stickerIndex(["b","a"]).length,401);
data.set(rolesKey, JSON.stringify({p3:["b"]}));
assert.equal(ui.stickerIndex(["b"])[0].item.key,"custom:p3:3-0");
packs[3].stickers[0].name="Changed";
data.set(packsKey,JSON.stringify(packs));
assert.equal(ui.stickerIndex(["b"])[0].lower,"changed");
const n = parses;
assert.equal(cache.releaseTemporary(),1);
assert.equal(ui.stickerIndex(["b"])[0].lower,"changed");
assert.equal(parses,n+1);
console.log("PASS repeated lookups, role changes, group, edits and cache release");
