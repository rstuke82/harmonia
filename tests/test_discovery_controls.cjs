// Exercise the components with deterministic hook state and rendered action handlers.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ts=require('../web/node_modules/typescript');
function component(name, props, initial) {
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
  const env={exports:{},require:k=>deps[k]||{}};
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
let requested;
const feed=component('Suggestions',{onRequest:r=>requested=r},[data]);
assert.equal(feed().filter(n=>n==='Request Album').length,1);
assert.ok(feed().includes('Awaiting approval'));
feed().find(n=>n?.props?.children==='Request Album').props.onClick();
assert.equal(requested.album,'One');
const state=[{accounts:[],mapping:{'1':'listener'},api_key:'old-key',url:'https://old'}];
const settings=component('Tracearr',{},state);
settings().find(n=>n?.props?.type==='url').props.onChange({target:{value:'https://new'}});
assert.equal(state[0].api_key,'');
assert.equal(Object.keys(state[0].mapping).length,0);

const week={plays:2,active_days:1,artist_count:1,track_count:1,daily:[0,0,0,0,0,0,2],artists:[{name:'Listener favorite',plays:2}],tracks:[],albums:[]};
const trends=component('ListeningStats',{stats:{7:week,30:{...week,plays:0}}},[]);
assert(trends().some(n=>String(n).includes('No dated plays')));
trends().find(n=>n?.type==='button' && n.props.children[0]===7).props.onClick();
assert(trends().includes('Listener favorite'));
assert.equal(trends().filter(n=>n?.type==='rect').length,7);
