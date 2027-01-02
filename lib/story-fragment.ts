// Extract only prose. Never offer an unfinished thought, summary, artwork plan
// or HTML payload as a fragment to copy or send back to a model.
export function storyProse(raw: string, summary = "summary") {
  const tag = summary.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
  const hidden = new RegExp("<(think|thinking|reasoning|analysis|summary|story[-_](?:status|theater|illustration)|" + tag + ")(?:\\s[^>]*)?>[\\s\\S]*?(?:<\\/\\1\\s*>|$)", "gi");
  return raw.replace(hidden, "").replace(/^\s*<content\s*>/i, "")
    .split(/<|\x60\x60\x60|\[内心\]|\[状态栏\]/, 1)[0].trim();
}

// An unfinished line of dialogue, emphasis or an explicit dangling clause.
// A short answer, a deliberate pause or missing final period alone is fine.
export function storyCutOff(text: string) {
  const tail = text.trimEnd();
  if (!tail || /[。！？!?…—.][*~]*$/.test(tail)) return false;
  const paragraph = tail.slice(tail.lastIndexOf("\n") + 1);
  return /[，、：,]$/.test(tail) || /「[^」]*$|『[^』]*$|“[^”]*$/u.test(paragraph)
    || ((paragraph.match(/\*\*/g)?.length ?? 0) % 2 === 1 && !/[」』”]$/.test(tail));
}

// A relay may resume at the exact break or replay part of the preceding text.
// Only trim a clear overlap. Keep short repeated words in natural dialogue.
export function storySuffix(prefix: string, next: string) {
  if (!prefix) return next;
  if (next.startsWith(prefix)) return next.slice(prefix.length);
  const line = prefix.slice(prefix.lastIndexOf("\n")+1);
  if (line.length >= 4 && /^[「『“]/.test(line) && next.startsWith(line)) return next.slice(line.length);
  for (let n = Math.min(prefix.length,next.length,512); n >= 8; n--) {
    if (prefix.endsWith(next.slice(0,n))) return next.slice(n);
  }
  return next;
}

// Keep the original opening exactly. Only the continuation can supply the
// current summary, status and other appendices. Never copy a reasoning block.
export function joinStoryFragment(prefix: string, rawTail: string, summary: string) {
  const tail = rawTail.replace(/<(think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,"").trim();
  const wrapped = /^<content\s*>/i.test(tail);
  const rest = tail.replace(/^<content\s*>\s*/i,"");
  const suffix = storySuffix(prefix, rest);
  const prose = storyProse(suffix,summary);
  if (!prose) return "";
  for (const [start,end] of [["「","」"],["『","』"],["“","”"]]) {
    if (prefix.lastIndexOf(start) <= prefix.lastIndexOf(end)) continue;
    const close = prose.indexOf(end), open = prose.indexOf(start);
    if (close < 0 || (open >= 0 && open < close)) return "";
  }
  return (wrapped || /<\/content>/i.test(rest) ? "<content>" : "") + prefix + suffix;
}
