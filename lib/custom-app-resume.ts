// Device-local visibility only. Never include a conversation, character or active app in this event.
export function takeResumeWindow(
  store: Pick<Storage, "getItem" | "setItem">,
  appId: string,
  now: number,
  returning: boolean,
) {
  const key = "float:custom-app:last-visible:v1:" + appId;
  try {
    const lastSeen = Number(store.getItem(key));
    store.setItem(key, String(now));
    if (returning && Number.isSafeInteger(lastSeen) && lastSeen > 0 && now - lastSeen >= 30 * 60000) {
      return { lastSeen, resumedAt: now };
    }
  } catch {
    // If storage is disabled, leave recovery to the foreground app.
  }
  return null;
}
