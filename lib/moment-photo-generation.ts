import { loadChatScope } from "./chat-scope-storage";
import { generateImageFromConfiguredApi, resolveConfiguredImageGenerationSettings } from "./image-generation-service";
import { resolveUserIdentity, loadUserIdentities } from "./settings-storage";

import { loadCharacters } from "./character-storage";
import { photoChoiceError } from "./moment-photo-policy";
export { isMomentEmptyScene } from "./moment-photo-policy";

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
    const noPeople = options.noPeople === true;
    const character = options.characterReference;
    const user = options.userReference;
    const owner = loadCharacters().find(item=>item.id===options.characterId);
    const problem = photoChoiceError(description,{character,user,noPeople},owner?.name,identity?.name);
    if (problem) throw new Error(problem);
    if (character && !owner) throw new Error("无法确认发帖角色，请检查参考图。");
    if (user && !identity) throw new Error("无法确认当前身份，请检查用户参考图。");
    const framing = character && !user
        ? "画面唯一人物是发帖角色。只按所附角色参考图还原本人，保留性别表现、五官和脸型，服饰、布景和道具不改变人物身份，禁止添加旁人。"
        : user && !character ? "只画用户参考图中的本人，发帖角色不出镜。" : "";
    return generateImageFromConfiguredApi({
        description: framing ? description+"\n"+framing : description, characterId: options.characterId, appId: "moments", settings,
        referenceSelection: { character, user, identity }, composition: noPeople ? "no-people" : "explicit-people",
        persistResult: false, signal: options.signal,
    });
}
