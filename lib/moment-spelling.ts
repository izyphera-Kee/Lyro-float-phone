import type { Character } from "./character-types";
import { loadBindingConfig, loadWorldBooks, resolveBinding } from "./settings-storage";
import { getCharacterWorldGroup } from "./character-world-storage";
import { findPath } from "./life-path";
import { momentNames } from "./moment-names";
import type { MomentPost } from "./moments-types";

// The owner’s own declared cast. Only constant, enabled entries bound to Moments
// are eligible here. No private conversation, other world's cards or memory scans.
export function declaredNames(owner: Character, circle?: string) {
    const slot = resolveBinding(loadBindingConfig(),owner.id,"moments");
    const ids = new Set(slot.worldBookIds);
    const source = [circle || "",owner.persona || "",owner.briefPersona || ""];
    if (ids.size) for (const book of loadWorldBooks()) {
        if (!ids.has(book.id) || !Array.isArray(book.entries)) continue;
        for (const e of book.entries) {
            if (!e || e.disable || !e.constant || !e.content) continue;
            source.push(e.content);
            if (source.length >= 100) return source;
        }
    }
    return source;
}

// Old guest rows have no trustworthy character ID. Offer spelling repair for
// known names on this owner's posts without converting a guest to a contact.
export function postSpellings(post: MomentPost, chars: Character[]) {
    return post.authorType === "character" && !post.chatAccountId
        ? ownerSpellings(post.authorId,chars) : momentNames([],[]);
}

export function ownerSpellings(ownerId: string, chars: Character[]) {
    const owner = chars.find(c=>c.id===ownerId);
    if (!owner) return momentNames([],[]);
    const group = getCharacterWorldGroup(owner.id);
    const linked = new Set<string>();
    for (const edge of group?.relations || []) {
        if (edge.fromCharacterId===owner.id) linked.add(edge.toCharacterId);
        if (edge.toCharacterId===owner.id) linked.add(edge.fromCharacterId);
    }
    const peers = chars.filter(c=>linked.has(c.id) && group?.memberIds.includes(c.id));
    const hint = group && findPath(owner.id,group.id)?.circleHint;
    return momentNames([],peers.map(c=>c.name),declaredNames(owner,hint || ""));
}
