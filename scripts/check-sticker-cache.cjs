// Run with Node 22.13+ (built-in TypeScript stripping); no browser or API calls.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const source = fs.readFileSync(path.join(__dirname, "../components/chat/message-bubble.tsx"), "utf8");
const start = source.indexOf("// Retain only a bounded set of recently displayed stickers.");
const end = source.indexOf("function StickerBubble(", start);
assert.ok(start >= 0 && end > start);
const cacheSource = stripTypeScriptTypes(source.slice(start, end));
const make = (stickers = [], assets = {}, reads = []) => new Function("registerTemporary", "loadCustomStickers", "resolveCustomStickerUrl", cacheSource + ";return { get:getCachedStickerUrl, set:cacheStickerUrl, size:()=>_stickerUrlCache.size, chars:()=>stickerCacheChars, resolve:resolveDisplayedStickerUrl };")(() => {}, () => stickers, async id => { reads.push(id); return assets[id] || null; });

let cache = make();
for (let i = 0; i < 128; i++) cache.set("sticker" + i, "url" + i);
cache.get("sticker0");
cache.set("extra", "url");
assert.equal(cache.get("sticker1"), undefined, "least recently used entry is evicted");
assert.equal(cache.get("sticker0"), "url0", "recently displayed image remains cached");
assert.equal(cache.size(), 128);

cache = make();
for (let i = 0; i < 2000; i++) cache.set("sticker" + i, "url" + i);
assert.equal(cache.size(), 128, "visiting more stickers must not grow the cache indefinitely");

cache = make();
const unit = "x".repeat(1024 * 1024);
for (let i = 0; i < 20; i++) cache.set("large" + i, unit);
assert.equal(cache.size(), 8, "total URL character budget is enforced");
assert.equal(cache.chars(), 8 * 1024 * 1024);
cache.set("large19", "short");
assert.equal(cache.chars(), 7 * 1024 * 1024 + 5, "overwrite releases the old character budget");
cache.set("huge", unit.repeat(9));
assert.equal(cache.get("huge"), undefined, "oversized URLs are left to visible bubble state instead of global retention");
assert.ok(cache.chars() <= 8 * 1024 * 1024);

const room = fs.readFileSync(path.join(__dirname, "../components/chat/chat-room.tsx"), "utf8");
assert.ok(!room.includes("prewarmStickerCache"), "entering a room must not decode every bound sticker pack");
assert.ok(source.includes("resolveCustomStickerUrl(sticker.assetId)"), "displayed stickers retain on-demand image loading");
console.log("PASS: bounded sticker count/size, recent use, overwrite accounting, oversized URLs and on-demand loading");

(async () => {
  const reads = [];
  const stickers = [{name:"target",assetId:"old"},{name:"unrelated",assetId:"never"},{name:"target",assetId:"missing"}];
  const c = make(stickers, {old:"stored-image"}, reads);
  assert.equal(await c.resolve("character", "target"), "stored-image");
  assert.deepEqual(reads, ["missing", "old"], "read only the requested name, preserving last-resolvable precedence");
  const externalReads = [];
  const external = make([...stickers, {name:"target",externalUrl:"https://example.test/sticker.gif"}], {}, externalReads);
  assert.equal(await external.resolve("character", "target"), "https://example.test/sticker.gif");
  assert.deepEqual(externalReads, [], "external same-name winner must not decode the bound collection");
  assert.equal(await external.resolve("character", "absent"), null);
  console.log("PASS: same-name precedence, missing-asset fallback, external URL and absent sticker");
})().catch(error => { console.error(error); process.exitCode = 1; });
