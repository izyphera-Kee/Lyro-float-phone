// Legacy photo tags use the same flag for one or both people.
export function photoSubjects(description: string, characterName?: string, userName?: string) {
    const text = description.normalize("NFKC").toLowerCase();
    function visible(value?: string) {
        const name = value?.normalize("NFKC").trim().toLowerCase();
        if (!name || /^(我|你|他|她|自己)$/.test(name)) return false;
        const parts = text.split(name);
        return parts.slice(1).some((part, i) => {
            const before = parts[i].trimEnd();
            const after = part.trimStart();
            if (/(?:摄影师?|拍摄者|拍照者|来自|没有|未出现|不出现|献给|送给|拍给|by):?\s*$/.test(before)) return false;
            if (/^(?:没有|未|不)(?:入镜|出镜|出现)|^(?:在镜头外|镜头外|负责拍|掌镜|拍摄|拍的|拍下|拍照|送的|买的|做的|视角|镜头下)/.test(after)) return false;
            return !/^的/.test(after) || /^的(?:脸|眼|唇|头|手|侧|正|背|身|半身|全身|近|特写|肖像|倒影|自拍|照片|合影|合照|轮廓|笑|剪影|影子|上半身|长发|短发)/.test(after);
        });
    }
    const both = /我们(?:俩|两个|两人)?的?(?:合照|合影|自拍|同框)|你和我|我和你|^两人同框|^情侣合照/.test(text);
    const user = both || visible(userName) || visible("用户") || /你(?:本人|的脸|的自拍|的肖像|出镜|入镜)|(?:和|与)你(?:的)?(?:合影|合照|同框)|\buser portrait\b/.test(text);
    const owner = both || visible(characterName) || visible("发帖人") || visible("角色") || visible("男主") || /本人出镜|自己出镜/.test(text);
    const portrait = /自拍(?!杆)|对镜拍|正脸|侧脸|人像|半身照|全身照|肖像|男人|男子|男生|男性|他(?:正|在|坐|站|走|躺|看|穿|拿|靠|倚)|\b(?:selfie|self-portrait|portrait|man|male)\b/.test(text);
    const other = /路人|女主|陌生|同事|朋友|游客|店员|模特|女[生人子孩]|\b(?:npc|woman|girl)\b/.test(text);
    return { character: owner || (!user && portrait && !other), user };
}

export function descriptionNeedsUserReference(description: string, userName?: string): boolean {
    return photoSubjects(description, undefined, userName).user;
}
