"use client";

// 表情包搜索联想：输入时按名称模糊匹配本地表情包，横向列表浮在输入框正上方，
// 点击直接发送（复用 onSendSticker 的 sticker 消息通道），发送后由父组件清空输入。
// 数据源 = 内置表情包（sticker-data，emoji 兜底）+ 当前会话角色绑定的自定义贴纸包（IndexedDB 解析出 url）。

import { useEffect, useMemo, useState } from "react";
import { STICKER_PACKS } from "@/lib/sticker-data";
import { registerTemporary } from "@/lib/float-temporary";
import { loadStickerPacksForCharacters, stickerSearchRevision } from "@/lib/custom-sticker-storage";
import { getThemeAssetMap } from "@/lib/theme-storage";

export type StickerSearchItem = {
  key: string;
  name: string;
  /** 自定义贴纸解析出的图片地址（dataUrl / externalUrl） */
  url?: string;
  assetId?: string;
  /** 内置表情的 emoji 兜底显示 */
  emoji?: string;
};

type StickerSearchSuggestProps = {
  /** 当前输入框的原始文本 */
  query: string;
  /** 会话相关的角色 id（单聊=[contactId]，群聊=participantIds） */
  characterIds: string[];
  /** 发送：与 ChatTextInputBar 的 onSendSticker 一致（name, url?） */
  onSend: (name: string, url?: string) => void;
  /** 关闭联想（发送后 / ESC / 失焦由父组件控制，这里只负责发送后收起） */
  onClose: () => void;
};

const DEBOUNCE_MS = 300;
const MAX_RESULTS = 12;

// Reuse only the last role/group's search metadata across IME remounts.
// Never cache the typed query or resolved image bytes.
type SearchEntry = { item: StickerSearchItem; lower: string };
let recent: (ReturnType<typeof stickerSearchRevision> & { scope: string; entries: SearchEntry[] }) | undefined;
registerTemporary("表情联想", {
  count: () => recent ? 1 : 0,
  drop: () => { recent = undefined; },
});

function stickerIndex(characterIds: string[]) {
  const scope = JSON.stringify(characterIds);
  const revision = stickerSearchRevision();
  if (recent && recent.scope === scope && recent.packs === revision.packs
      && recent.assignments === revision.assignments) return recent.entries;

  const entries: SearchEntry[] = [];
  const add = (item: StickerSearchItem) => entries.push({ item, lower: item.name.toLowerCase() });
  for (const pack of loadStickerPacksForCharacters(characterIds)) {
    for (const sticker of pack.stickers) {
      add({ key: `custom:${pack.id}:${sticker.id}`, name: sticker.name, url: sticker.externalUrl, assetId: sticker.assetId });
    }
  }
  for (const pack of STICKER_PACKS) {
    for (const sticker of pack.stickers) {
      add({ key: `builtin:${sticker.name}`, name: sticker.name, emoji: sticker.emoji });
    }
  }
  recent = { ...revision, scope, entries };
  return entries;
}

export function StickerSearchSuggest({ query, characterIds, onSend, onClose }: StickerSearchSuggestProps) {
  // ── 防抖：输入停止 300ms 后再匹配 ──
  const [debouncedQuery, setDebouncedQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // ── 加载自定义贴纸（按会话角色绑定的包），解析出 name → url ──
  // Mounts can be short-lived during IME composition. Don't read the pack
  // store or build the index until the first settled query in this mount.
  const ready = debouncedQuery !== "" && debouncedQuery === query.trim();
  const results = useMemo(() => {
    if (!ready) return [];
    const q = debouncedQuery.toLowerCase();
    const scored: { item: StickerSearchItem; rank: number }[] = [];
    for (const { item, lower } of stickerIndex(characterIds)) {
      const index = lower.indexOf(q);
      if (index >= 0) scored.push({ item, rank: lower === q ? 0 : index === 0 ? 1 : 2 });
    }
    scored.sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length);
    const seen = new Set<string>();
    const out: StickerSearchItem[] = [];
    for (const { item } of scored) {
      if (seen.has(item.name)) continue;
      seen.add(item.name);
      out.push(item);
      if (out.length >= MAX_RESULTS) break;
    }
    return out;
  }, [ready, debouncedQuery, characterIds]);

  // Only resolve the at-most-12 matches, never decode a whole sticker collection
  // while the user is composing text. Ignore results from an older query.
  const [assets, setAssets] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    const ids = [...new Set(results.filter(item => !item.url && item.assetId).map(item => item.assetId!))];
    if (!ids.length) { setAssets({}); return; }
    void getThemeAssetMap(ids).then(map => { if (!cancelled) setAssets(map); })
      .catch(() => { if (!cancelled) setAssets({}); });
    return () => { cancelled = true; };
  }, [results]);

  if (!debouncedQuery || debouncedQuery !== query.trim() || results.length === 0) return null;

  return (
    <div
      className="sticker-search-suggest"
      style={{ position: "absolute", left: 0, right: 0, bottom: "100%", zIndex: 60, marginBottom: 6 }}
      // 阻止 mousedown 默认行为：点击列表项时不触发 textarea 失焦，避免列表在 click 前被 blur 关掉
      onMouseDown={(event) => event.preventDefault()}
    >
      <div
        className="flex items-stretch gap-2 overflow-x-auto px-3 py-2.5 rounded-2xl hide-scrollbar"
        style={{
          background: "color-mix(in srgb, var(--c-card) 96%, transparent)",
          border: "1px solid var(--c-card-border)",
          boxShadow: "0 8px 28px rgba(0,0,0,0.12)",
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          maxWidth: "100%",
        }}
      >
        {results.map((original) => {
          const item = { ...original, url: original.url || (original.assetId ? assets[original.assetId] : undefined) };
          return (
          <button
            key={item.key}
            type="button"
            disabled={Boolean(item.assetId && !item.url)}
            onClick={() => {
              onSend(item.name, item.url);
              onClose();
            }}
            className="shrink-0 flex flex-col items-center gap-1 px-2.5 py-2 rounded-xl bg-transparent border-none cursor-pointer transition-transform active:scale-95"
            style={{ minWidth: 64 }}
            title={item.name}
          >
            <span className="w-14 h-14 flex items-center justify-center overflow-hidden">
              {item.url ? (
                <img src={item.url} alt={item.name} className="w-14 h-14 object-contain" draggable={false} />
              ) : item.emoji ? (
                <span className="text-[32px] leading-none">{item.emoji}</span>
              ) : (
                <span className="ts-11 text-[var(--c-text)] w-full text-center truncate">{item.name}</span>
              )}
            </span>
            <span className="ts-11 text-[var(--c-text)] opacity-75 max-w-[64px] truncate leading-tight">{item.name}</span>
          </button>
        ); })}
      </div>
    </div>
  );
}
