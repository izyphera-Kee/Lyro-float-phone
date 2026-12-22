// node scripts/check-moment-photos.mjs — synthetic identities, no network.
// Run both entry points and inspect the actual transport body at a fake fetch.
import {strict as assert} from "node:assert";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
import {runInNewContext} from "node:vm";
import {webcrypto} from "node:crypto";

const dir=mkdtempSync(join(tmpdir(),"photos-"));
process.on("exit",()=>rmSync(dir,{recursive:true,force:true}));
const files=["image-reference-selection","moment-photo-policy","image-generation-service",
    "moment-photo-generation","moments-engine","generated-image-retry"];
const ver=parseInt(JSON.parse(readFileSync("node_modules/typescript/package.json")).version);
execFileSync(process.execPath,["node_modules/typescript/bin/tsc",...(ver>=6?["--ignoreConfig"]:[]),
    "--noCheck","--noResolve","--module","commonjs","--target","es2022","--outDir",dir,...files.map(n=>"lib/"+n+".ts")]);
const actor={id:"a",name:"Aster"}, player={id:"u",name:"Eve"};
const img=id=>"data:image/png;base64,"+btoa(id);
const settings={enabled:true,requestMode:"direct",baseUrl:"https://example.invalid/v1",model:"image",
    apiKey:"test",size:"auto",extraPrompt:"",characterReferences:{a:{assetId:"owner"},b:{assetId:"other"}},
    userReferences:{u:{assetId:"player"}}};
const sent=[],noop=()=>{};
let unavailable=false;
const mocks={
    "./kv-db":{registerKvMigration:noop,kvGet:noop,kvSet:noop},
    "./chat-scope-storage":{loadChatScope:()=>({})},
    "./character-storage":{loadCharacters:()=>[actor]},
    "./chat-asset-storage":{getChatImageFromIndexedDB:async id=>unavailable?null:img(id)},
    "./settings-storage":{resolveBinding:()=>({}),loadBindingConfig:noop,loadImageGenerationSettings:()=>settings,
        loadUserIdentities:()=>[player],resolveUserIdentity:()=>player},
    "./image-generation-binding":{applyImageGenerationBinding:s=>s},
    "./moments-storage":{updateMomentPost:noop},
    "./abort-utils":{throwIfAborted:noop},
};
for (const name of files) {
    const exports={};
    runInNewContext(readFileSync(join(dir,name+".js"),"utf8"),{exports,require:k=>mocks[k]||{},
        fetch:async(url,init)=>{sent.push({url,body:init.body});throw new Error("captured");},
        crypto:webcrypto,process:{env:{}},TextEncoder,Blob,FormData,URL,atob,btoa,setTimeout,clearTimeout,AbortController});
    mocks["./"+name]=exports;
}
const {parseMomentPostResponse:parse,generateMomentPhotoUrl:generate}=mocks["./moments-engine"];
const {retryMomentGeneratedPhoto:retry}=mocks["./generated-image-retry"];
const classify=desc=>parse("[朋友圈]hello[照片："+desc+"][/朋友圈]",player.name,actor.name);
async function automatic(desc) {
    const p=classify(desc);
    if (p.confirmSubjects) return;
    await generate(p.photoDescription,"a",p.photoUseReferenceImage,p.photoUseUserReferenceImage,undefined,p.photoNoPeople,"u");
}
const post={id:"p",authorType:"character",authorId:"a",photoDescription:"片场一位演员托着下巴，桌上有咖啡",
    photoUseReferenceImage:false,photoUseUserReferenceImage:false};
for (const desc of ["片场一位演员托着下巴，桌上有咖啡","女孩在咖啡馆看着镜头","不使用参考图：男人自拍",
    "无人空景：一名青年坐在桌边","角色出镜：无人出镜的街景","使用参考图：未知","路人背影","不确定主体"]) {
    assert(classify(desc).confirmSubjects,desc);
    await automatic(desc);
}
await assert.rejects(retry(post),/参考图/);
await assert.rejects(retry(post,undefined,false,false,true),/冲突/);
await assert.rejects(retry(post,"我们俩的合照",true,false),/合照/);
unavailable=true;
await assert.rejects(automatic("角色出镜：自拍"),/参考图/);
await assert.rejects(retry(post,undefined,true),/参考图/);
unavailable=false;
settings.characterReferences.a.enabled=false;
await assert.rejects(automatic("Aster 的自拍"),/停用/);
settings.characterReferences.a.enabled=true;
settings.provider="novelai";
await assert.rejects(automatic("角色出镜：半身照"),/参考图/);
settings.provider="openai";
assert.equal(sent.length,0);
async function capture(task,expected) {
    await assert.rejects(task,/captured/);
    assert.equal(sent.length,1);
    const {url,body}=sent.pop();
    if (expected) {
        assert.match(url,/images\/edits$/);
        assert.equal(await body.get("image").text(),expected);
    } else {
        assert.match(url,/images\/generations$/);
        assert(JSON.parse(body).prompt.includes("无人空景"));
    }
}
for(const desc of ["角色出镜：室内喝咖啡","自拍，身后是一片空地","我坐在桌前喝咖啡","Aster的半身照","使用参考图：Aster站在街头"])
    await capture(automatic(desc),"owner");
await capture(automatic("用户出镜：Eve的照片"),"player");
await capture(retry(post,undefined,true,false,false),"owner");
for(const desc of ["无人空景：片场的道具","咖啡和剧本","窗外的风景","不使用参考图：桌上的蛋糕"])
    await capture(automatic(desc));
assert(classify("两人同框：并肩看海").photoUseReferenceImage);
assert(classify("两人同框：并肩看海").photoUseUserReferenceImage);
settings.requestMode="server";
await assert.rejects(automatic("角色出镜：侧脸"),/captured/);
assert.equal(JSON.parse(sent.pop().body).referenceImageDataUrl,img("owner"));
console.log("PASS: owner, player, pair flags, stills, legacy posts, no paid fallback, direct and server reference bodies");
