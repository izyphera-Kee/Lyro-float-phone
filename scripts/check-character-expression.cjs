const { assert, load }=require('./helpers/component-test-env.cjs');
const { applyCharacterExpression:apply }=load('lib/character-expression.ts');
const row={role:'assistant',sessionId:'s',senderCharacterId:'a',status:'sent',content:'算你过关。TEST_A',innerMonologue:'好想现在抱住对方。TEST_B'};
function check(history,options={}){
 const input={scene:'chat',sessionId:'s',speakers:['a'],history,...options};
 const turn={role:'user',content:'TEST_C'},messages=[{role:'system',content:'FORMAT'},turn];
 const before=JSON.stringify(history);
 apply(messages,input);
 apply(messages,input);
 assert.equal(JSON.stringify(history),before);
 if(messages.length===2)return '';
 assert.equal(messages.length,3);
 if(input.scene!=='story')assert.equal(messages.at(-1),turn);
 const hint=messages.find(m=>m.content.startsWith('【中文对白与心声】'));
 assert.equal(hint.role,'system');
 assert.doesNotMatch(hint.content,/TEST_|过关/);
 return hint.content;
}
assert.match(check([row]),/近期已有评判式/);
assert.match(check([row]),/近期已写过迫不及待/);
assert.match(check([row,row]),/近期同一人有重复起句/);
for(const bad of [{sessionId:'other'},{role:'user'},{isRetracted:true},{senderCharacterId:'other'},{mediaType:'image'},{status:'failed'},{status:'sending'}]){
 assert.doesNotMatch(check([{...row,...bad}]),/近期已/);
}
assert.doesNotMatch(check([row,...Array(24).fill({...row,content:'',innerMonologue:''})]),/近期已/);
const group={scene:'group',speakers:['a','b']};
assert.doesNotMatch(check([row,{...row,senderCharacterId:'b'}],group),/近期同一人/);
assert.doesNotMatch(check([{...row,senderCharacterId:null}],group),/近期已/);
assert.match(check([{...row,senderCharacterId:null,content:'「算你过关。」他巴不得现在就抱紧对方。'}],{scene:'story'}),/近期已有评判式[^]*近期已写过迫不及待/);
assert.equal(check([row],{enabled:false}),'');
for(const instruction of ['逐字保留','用英文回答','Reply in French']){
 assert.equal(check([row,{role:'user',sessionId:'s',content:instruction}]),'');
 assert.equal(check([row],{scene:'story',instruction}),'');
}
console.log('PASS · scoped expression guidance, no raw quotes, opt-out, recent turns and overrides');
