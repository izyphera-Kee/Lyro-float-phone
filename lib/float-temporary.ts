// Only derived in-process state belongs here. No persistent stores, paid
// generation results, unsaved writes or user content may be cleared.
type Temporary = { count: () => number; drop: () => void };
const stores = new Map<string, Temporary>();

export function registerTemporary(name: string, store: Temporary) {
    stores.set(name, store);
}

export function temporaryCounts() {
    return Array.from(stores, ([name, store]) => ({name, count: store.count()}))
        .filter(row => row.count > 0);
}

export function releaseTemporary() {
    const active = temporaryCounts();
    for (const row of active) stores.get(row.name)?.drop();
    return active.length;
}
