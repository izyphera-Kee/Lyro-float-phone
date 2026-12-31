// Local fixtures and IndexedDB, no network.
const {assert,load,React,createRoot,act,mock,props}=require('./helpers/component-test-env.cjs');
const {momentNames}=load('lib/moment-names.ts');
const names=momentNames(['陈宁','夏雨'],['陆晓风','林晓晴','林小晴'],['同事：宋小禾，好友：阿萤。']);
assert.equal(momentNames([],[],['好友宋小禾是医生']).guest('送筱河'),'宋小禾');
assert.equal(momentNames([],[],['队友陈宁。']).guest('晨凝'),'陈宁');
assert.equal(names.guest('琳小青'),'');
assert.equal(names.guest('晨凝'),'');
assert.equal(momentNames(['陈宁'],[],['好友陈宁']).reply('晨凝'),'晨凝');
assert.equal(names.guest('夏雨'),'');
assert.equal(names.guest('送筱河'),'宋小禾');
assert.equal(names.guest('阿莹'),'阿萤');
assert.equal(names.spelling('鹿小枫'),'陆晓风');
assert.equal(names.spelling('琳小青'),'琳小青'); // ambiguous
assert.equal(names.spelling('林小晴'),'林小晴');
assert.equal(names.guest('小贝'),'小贝');
assert.equal(names.guest('p2'),'');
const chars=[{id:'a',name:'甲',persona:'同学：梅小荷。'},{id:'b',name:'段小玉'},{id:'c',name:'张小圆'}];
mock('lib/character-storage.ts',{loadCharacters:()=>chars});
mock('lib/character-world-storage.ts',{getCharacterWorldGroup:()=>({id:'g',memberIds:['a','b'],relations:[
 {fromCharacterId:'a',toCharacterId:'b'},{fromCharacterId:'a',toCharacterId:'c'}]})});
mock('lib/settings-storage.ts',{loadBindingConfig:()=>({}),resolveBinding:()=>({worldBookIds:['w']}),
 loadWorldBooks:()=>[{id:'w',entries:[{constant:true,content:'朋友：白小晴。'},{constant:true,disable:true,content:'曾小雨'},{constant:false,content:'李小圆'}]},
 {id:'other',entries:[{constant:true,content:'陶小乐'}]}]});
mock('lib/life-path.ts',{findPath:()=>({circleHint:'童小安'})});
const {postSpellings}=load('lib/moment-spelling.ts');
const data={authorId:'a',authorType:'character',visibility:['a'],content:'TEST'};
const spelling=postSpellings(data,chars).spelling;
for(const [input,output] of [['断筱玉','段小玉'],['梅晓河','梅小荷'],['白筱晴','白小晴'],['佟晓安','童小安'],['章晓园','章晓园'],['增筱雨','增筱雨'],['李晓园','李晓园'],['桃小乐','桃小乐']])assert.equal(spelling(input),output);
assert.equal(postSpellings({...data,chatAccountId:'alt'},chars).spelling('断筱玉'),'断筱玉');
// Exercise the legacy text parser with a stub transport and the real storage.
async function legacy(api) {
 const ts=require('typescript');
 const src=require('fs').readFileSync('lib/moments-engine.ts','utf8');
 const fn=src.slice(src.indexOf('async function generateNPCReactionsViaLLM('),src.indexOf('// ── AI Reactions'));
 const js=ts.transpileModule(fn,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 let scope='a',switchAccount=false;
 const deps={...api,readPaths:()=>({}),loadChatScope:()=>scope,
   buildNPCReactionMessages:async()=>({apiConfig:{}}),
   callLLM:async()=>{
    if(switchAccount)scope='b';
    return '[NPC点赞]梅晓河,断筱玉,晨凝[/NPC点赞]\n[NPC评论]\n梅晓河：回头聊\n断筱玉：伪造角色\n晨凝：伪造用户\n小贝 回复 梅晓河：好呀\n[/NPC评论]';
   },
   loadCharacters:()=>chars,loadUserIdentities:()=>[{name:'陈宁'}],getUserName:()=>'陈宁',
   getVisibleMomentCommentsForCharacter:(p,id,rows)=>rows,momentNames,
   declaredNames:load('lib/moment-spelling.ts').declaredNames,
   normalizeIdentityName:x=>x.trim().toLowerCase(),dispatchMomentsUpdated(){},triggerCharacterReplyIfNeeded(){}};
 const parse=Function(...Object.keys(deps),js+'\nreturn generateNPCReactionsViaLLM;')(...Object.values(deps));
 const post=api.addMomentPost({...data,content:'legacy'});
 await parse(post,chars[0]);
 const rows=api.loadMomentComments(post.id),likes=api.loadMomentPosts().find(p=>p.id===post.id).likes;
 assert.deepEqual(rows.map(r=>r.authorName),['梅小荷','小贝']);
 assert.deepEqual(likes.map(r=>r.authorName),['梅小荷']);
 assert.equal(rows[0].authorId,likes[0].authorId);
 assert.equal(rows[1].replyToCommentId,rows[0].id);
 assert.equal(rows[1].replyToAuthorId,rows[0].authorId);
 assert.equal(rows[1].replyToAuthorName,'梅小荷');
 switchAccount=true;
 const stale=api.addMomentPost({...data,content:'switched'});
 await parse(stale,chars[0]);
 assert.deepEqual(api.loadMomentComments(stale.id),[]);
 assert.deepEqual(api.loadMomentPosts().find(p=>p.id===stale.id).likes,[]);
}
async function main(){
 const db=load('lib/moments-db.ts').momentsDb;
 const api=load('lib/moments-storage.ts');
 await api.hydrateMomentsStorage();
 await legacy(api);
 const actor={authorType:'npc',authorId:'face_a',authorName:'梅晓河',face:{scope:'circle_a'}};
 const post=api.addMomentPost(data);
 const alt=api.addMomentPost({...data,chatAccountId:'alt',content:'alt'});
 const next=api.addMomentPost({...data,content:'next'});
 const add=(p,m)=>api.addMomentComment({postId:p.id,...actor,content:'TEXT',...m});
 const a=add(post,{});
 const b=add(post,{authorId:'reply',authorName:'访客',replyToCommentId:a.id,replyToAuthorType:'npc',replyToAuthorName:actor.authorName});
 const old=add(next,{});
 const other=add(alt,{});
 const separate=add(next,{authorId:'face_b',face:{scope:'circle_b'}});
 const liked=api.updateMomentPost(post.id,{likes:[actor]});
 mock('components/chat/message-bubble.tsx',{BilingualTextBlock:()=>null,MediaImageWithPreview:()=>null});
 mock('components/chat/familiar-book.tsx',{FaceDialog:()=>null});
 mock('components/chat/moment-share-dialog.tsx',{MomentShareDialog:()=>null});
 mock('lib/chat-storage.ts',{resolveChatCharacterAvatar:()=>null});
 mock('lib/chat-scope-storage.ts',{loadChatScope:()=>({}),resolveChatAccountUserIdentity:()=>null});
 mock('lib/image-generation-service.ts',{hasCharacterReferenceImage:()=>false,hasUserReferenceImage:()=>false});
 mock('lib/generated-image-retry.ts',{});
 mock('lib/favorites-storage.ts',{});
 const {MomentPostCard}=load('components/chat/moment-post-card.tsx');
 const host=document.getElementById('root'),root=createRoot(host);
 const render=()=>root.render(React.createElement(MomentPostCard,{post:api.loadMomentPosts().find(p=>p.id===liked.id),onUpdate:render}));
 await act(render);
 assert.equal(host.querySelector('.feed-comment-author').textContent,'梅小荷');
 assert.match(host.querySelector('.feed-like-summary-text').textContent,/梅小荷/);
 assert.equal(a.authorName,'梅晓河');
 await act(()=>host.querySelector('[aria-label="编辑评论"]').click());
 const box=document.querySelector('.feed-post-edit-body input');
 assert.equal(box.value,'梅小荷');
 await act(()=>props(box).onChange({target:{value:'梅小和'}}));
 await act(()=>document.querySelector('.feed-post-edit-dialog .ui-btn-action').click());
 assert.equal(host.querySelector('.feed-comment-author').textContent,'梅小和');
 assert.match(host.querySelector('.feed-like-summary-text').textContent,/梅小和/);
 await act(()=>root.unmount());
 const read=c=>db.comments.get(c.id);
 for (const row of [a,old])assert.deepEqual(await read(row),{...row,authorName:'梅小和',confirmedName:true});
 assert.equal((await read(other)).authorName,'梅晓河');
 assert.equal((await read(separate)).authorName,'梅晓河');
 assert.equal((await read(b)).replyToAuthorName,'梅小和');
 assert.equal((await read(b)).replyToCommentId,a.id);
 assert.equal((await db.posts.get(post.id)).likes[0].authorName,'梅小和');
 console.log('PASS · signed names, same-sound collisions, current world and account, legacy UI, reply linkage, durable corrections');
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
