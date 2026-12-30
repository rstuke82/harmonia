// Exercise the components with deterministic hook state and rendered action handlers.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ts=require('../web/node_modules/typescript');
function component(name, props, initial, modules={}) {
  const jsx=(type,props)=>({type,props});
  let i=0;
  const deps={
    react:{useRef:v=>({current:v}),useEffect(){},useState:v=>{
      const index=i++;
      if(!(index in initial))initial[index]=v;
      return [initial[index],n=>{initial[index]=typeof n==='function'?n(initial[index]):n}];
    }},
    'react/jsx-runtime':{jsx,jsxs:jsx},'./Auth':{useAccount:()=>({admin:true})}
  };
  const env={exports:{},require:k=>modules[k]||deps[k]||{}};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('web/src/'+name+'.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,env);
  function walk(n){return Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.props?.children)]:[n]}
  return ()=>{i=0;return walk(env.exports.default(props))};
}
const rows=[{name:'Zoo',url:'https://open.spotify.com/playlist/a',id:'z',personal_name:'My mix'},{name:'Arc',id:'a',url:'https://music.apple.com/us/playlist/b'}];
const sources=component('SharedPlaylists',{mode:'sources'},[rows]);
assert.ok(sources().indexOf('Arc')<sources().indexOf('Zoo'));
assert.ok(sources().includes('Your Plex name · My mix'));
sources().find(n=>n?.props?.type==='search').props.onChange({target:{value:'zOo'}});
assert.ok(!sources().includes('Arc'));
sources().find(n=>n?.props?.type==='search').props.onChange({target:{value:''}});
sources().find(n=>n?.props?.value==='All providers').props.onChange({target:{value:'Apple Music'}});
assert.ok(!sources().includes('Zoo'));
assert.ok(sources().includes('Arc'));
const data={updated_at:1,rows:[{album:'One',artist:'Singer',requestable:true,section:'Recommended for you'},{album:'Two',artist:'Singer',requestable:false,availability:'Awaiting approval',section:'Trending now'}]};
let requested,linked;
const feed=component('Suggestions',{onRequest:r=>requested=r,onLink:r=>linked=r},[data]);
assert.equal(feed().filter(n=>n==='Request Album').length,1);
assert.ok(feed().includes('Awaiting approval'));
feed().find(n=>n?.props?.children==='Request Album').props.onClick();
assert.equal(requested.album,'One');
assert.ok(feed().includes('Don’t recommend this artist'));
assert.ok(!feed().includes('Link to Library'));
const shelf='Albums listened to but not in your library';
data.rows=[{section:shelf,artist:'Singer',album:'Lost',plays:3,missing_tracks:1,requestable:true}];
data.listening={updated:1};
assert.ok(feed().includes(shelf));
assert.ok(!feed().includes('Don’t recommend this artist'));
assert.ok(feed().includes('Ignore album'));
assert.ok(!feed().some(n=>n?.props?.label==='Actions for Lost'));
feed().find(n=>n?.props?.children==='Link to Library').props.onClick();
assert.equal(linked,data.rows[0]);
feed().find(n=>n?.props?.children==='Request Album').props.onClick();
assert.equal(requested.album,'Lost');
const state=[{accounts:[{id:'1'}],mapping:{'1':{username:'Old',token:'secret'}}}];
const settings=component('ListenBrainz',{},state);
settings().find(n=>n?.props?.value==='Old').props.onChange({target:{value:'New'}});
assert.equal(state[0].mapping['1'].token,'');

async function historyActions(){
  let rejectSave, submit;
  const model=[data];
  const render=component('Suggestions',{onLink:(_,save)=>submit=save},model,{
    './api':{request:()=>new Promise((_,reject)=>{rejectSave=reject})}
  });
  for(const action of ['Ignore album','Link to Library']){
    assert.ok(render().includes('Lost'));
    const request=render().find(n=>n?.props?.children===action).props.onClick();
    const pending=submit?submit({library_album_id:'target'}):request;
    assert.ok(!render().includes('Lost'));
    model[0]={...data,rows:data.rows.map(r=>({...r}))};
    assert.ok(!render().includes('Lost'));
    rejectSave(new Error('Save failed'));
    await pending;
    assert.ok(render().includes('Lost'));
  }
  render().find(n=>n?.type==='select').props.onChange({target:{value:'5'}});
  assert.ok(!render().includes('Lost'));
}
historyActions().catch(e=>{console.error(e);process.exitCode=1});
