import { photoSubjects } from "./image-reference-selection";

// Only descriptions go through this classifier. Names in the caption, people
// behind the camera and clothing left on a chair are not necessarily subjects.
export function isMomentEmptyScene(description:string) {
    if (/无人出镜|无人物|不出现任何人物|没有任何人物|\bno (?:people|humans|persons)\b/i.test(description)) return true;
    if (/出镜|自拍|正脸|侧脸|穿着|回头|走在|站在|坐在|背影|合影|同框|\b(?:man|woman|selfie|portrait)\b/i.test(description)) return false;
    return /没有(?:任何)?(?:人物|行人|人影)|不(?:出现|包含|添加)(?:任何)?(?:人物|行人|人影)|(?:无人|空无一人)的?(?:空景|街道|房间|海滩)|\b(?:no one (?:in frame|visible)|unoccupied|empty (?:room|street|beach))\b/i.test(description);
}

const people = /人影|少女|他在|她在|嘴角|俯身|对镜|他的|她的|他正|她正|低头|仰头|抬头|垂眸|侧身|戴着|闭眼|眨眼|表情|神情|镜头前的我|出镜|入镜|合照|合影|同框|双人照|自拍(?!杆)|人像|肖像|侧颜|脸|面容|笑容|五官|眼神|眼睛|下颌|下巴|嘴唇|笑着|看向|看着镜头|托腮|托着腮|身穿|穿着|身着|穿了|古装[男女]|穿[白黑红蓝灰]|短发|长发|发丝|头发|背影|身影|剪影|上半身|半身照|全身照|伸手|手指|手腕|手臂|手背|一只手|手里|握着|捧着|拿着|靠在|坐在|站在|躺在|路人|同事|游客|模特|演员|陌生人|[男女](?:生|人|性|孩|子|士|主|青年)|少年|少女|姑娘|青年|帅哥|美女|\b(?:portrait|selfie|actor|face|man|woman|girl|boy|male|female|person|model|sitting|standing|hair|wearing|holding|hands?)\b/i;
const objects = /特写.*(?:物品|食物|饮品)|景色|景物|风景|天空|海面|海边|日出|日落|晚霞|夕阳|云层|街景|街道|夜景|山景|雪景|雨景|灯光|建筑|房间|窗外|桌面|桌上|餐桌|咖啡|冷萃|奶茶|饮料|蛋糕|早餐|午餐|晚餐|夜宵|食物|美食|花束|花瓶|书本|剧本|耳机|键盘|静物|\b(?:landscape|sunset|sky|food|coffee|still life|scenery)\b/i;
const group = /两人同框|双人照|情侣合照|我们(?:俩|两个|两人)?的?(?:合照|合影|自拍|同框)|你和我|我和你/;
const unrelated = /陌生|路人|游客|店员|同事|模特|好友|朋友|群像|其他人|\b(?:stranger|bystander|npc|crowd)\b/i;
export type PhotoChoice = {character:boolean; user:boolean; noPeople:boolean};
export function photoPlan(text:string, name?:string, userName?:string, mode?:string) {
    const description=text.normalize("NFKC").trim();
    const visible=description.replace(/(?:未|不|没有|无人)(?:入镜|出镜)|(?:无|没有|不出现)(?:任何)?(?:人物|行人|人影)|\bno (?:people|humans|persons)\b/gi,"");
    const subject=photoSubjects(description,name,userName);
    const portrait=subject.character || subject.user || people.test(visible);
    const empty=mode==="无人空景" || isMomentEmptyScene(description);
    const pair=mode==="两人同框" || group.test(description);
    const user=mode==="用户出镜" || pair || (mode==="使用参考图" && subject.user);
    const firstPerson=/(?:^|[，。；\s])(?:我|自己|本人)(?:本人|穿|身着|坐|站|靠|拿|举|托|正|对镜|在镜头|出镜|的脸|侧身|看向)|\bself[- ]portrait\b/i.test(description);
    const owner=mode==="角色出镜" || pair || (!user && (subject.character ||
        (firstPerson && !subject.user && !unrelated.test(description))))
        || (mode==="使用参考图" && subject.character);
    const still=!portrait && !owner && !user && (empty || objects.test(description));
    // An untagged woman, a bystander, or conflicting tags require a decision.
    // Never infer a player's face just because the subject is female.
    const conflict=(!mode && unrelated.test(visible) && owner && !pair) || (empty && (portrait || owner || user)) ||
        (mode==="用户出镜" && subject.character && !subject.user) ||
        (mode==="角色出镜" && subject.user && !pair) ||
        (mode==="不使用参考图" && portrait) ||
        (!mode && subject.user && !pair) ||
        (mode==="使用参考图" && !owner && !user) ||
        (!pair && !owner && !user && !still);
    return {character:owner, user, noPeople:still, confirm:!!(description && conflict),
        suggestOwner:!!(portrait && !user && !subject.user && !unrelated.test(visible))};
}

export function photoChoiceError(description:string, choice:PhotoChoice, characterName?:string, userName?:string) {
    const {character,user,noPeople}=choice;
    if (noPeople) {
        if (character || user || !photoPlan(description,characterName,userName,"无人空景").noPeople)
            return "画面描述与无人空景冲突，请修改描述或选择出镜人物的参考图。";
    } else if (!character && !user) {
        return "请选出镜人物的参考图，或确认无人空景。";
    } else if (isMomentEmptyScene(description)) {
        return "提示词要求无人出镜，请先修改描述或取消人物参考图。";
    } else if (group.test(description) && (!character || !user)) {
        return "合照需要同时选择角色和用户参考图。";
    }
    return "";
}
