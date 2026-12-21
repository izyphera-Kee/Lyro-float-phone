import { loadChatScope } from "./chat-scope-storage";
import { generateImageFromConfiguredApi, resolveConfiguredImageGenerationSettings } from "./image-generation-service";
import { resolveUserIdentity, loadUserIdentities } from "./settings-storage";

export function isMomentEmptyScene(description: string) {
    if (/无人出镜|无人物|不出现任何人物|没有任何人物|\bno (?:people|humans|persons)\b/i.test(description)) return true;
    // An empty street or room can describe the background of a portrait.
    if (/出镜|自拍|正脸|侧脸|穿着|回头|走在|站在|坐在|背影|合影|同框|\b(?:man|woman|selfie|portrait)\b/i.test(description)) return false;
    return /无人出镜|无人物|没有(?:任何)?(?:人物|行人|人影)|不(?:出现|包含|添加)(?:任何)?(?:人物|行人|人影)|(?:无人|空无一人)的?(?:空景|街道|房间|海滩)|\b(?:no (?:people|humans|persons)|no one (?:in frame|visible)|unoccupied|empty (?:room|street|beach))\b/i.test(description);
}

export async function generateMomentPhoto(description: string, options: {
    characterId?: string;
    identityId?: string | null;
    characterReference: boolean;
    userReference: boolean;
    noPeople?: boolean;
    signal?: AbortSignal;
}) {
    const settings = resolveConfiguredImageGenerationSettings(options.characterId, "moments");
    const identityId = options.identityId ?? loadChatScope().userIdentityId;
    const identity = identityId ? loadUserIdentities().find(item => item.id === identityId)
        : resolveUserIdentity(options.characterId, "moments");
    const noPeople = options.noPeople === true || isMomentEmptyScene(description);
    // Pass intent through unchanged. The service reads and validates each required image once.
    const character = !noPeople && options.characterReference;
    const user = !noPeople && options.userReference;
    return generateImageFromConfiguredApi({
        description, characterId: options.characterId, appId: "moments", settings,
        referenceSelection: { character, user, identity }, composition: noPeople ? "no-people" : "explicit-people",
        persistResult: false, signal: options.signal,
    });
}
