const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),ts=require('../web/node_modules/typescript');
const jsx=(type,props)=>({type,props});
let slot=0,state=[],calls=[],effect;
const row={track_key:'id',artist:'Example',album:'Record',title:'Song',sources:['apple'],events:2,latest:2,earliest:1,status:'Missing',choices:[]};
const req=async(path,options)=>{
 calls.push([path,options&&JSON.parse(options.body)]);
 if(!options)return {configured:true,rows:[]};
 return {feedback:{total:0},configured:true,rows:[row],events:2,counts:{Missing:1},checksum:'abc',cache:{plex:true,lidarr:true},added:1,changed:0,absent:0};
};
const deps={react:{useEffect(f){effect=f},useMemo(f){return f()},useState(value){const i=slot++;if(!(i in state))state[i]=value;return [state[i],v=>{state[i]=v}]}},'react/jsx-runtime':{jsx,jsxs:jsx},'./Auth':{useAccount:()=>({admin:true})},'./api':{request:req}};
const env={exports:{},require:n=>deps[n]||{},File:class{},console};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('web/src/ListeningHistory.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,env);
function button(name){slot=0;function find(n){if(!n?.props)return;if(n.type==='button'&&n.props.children===name)return n;return [n.props.children].flat(Infinity).map(find).find(Boolean)}return find(env.exports.default())}
(async()=>{
 button('x');effect();await new Promise(resolve=>setImmediate(resolve));
 await button('Preview server file').props.onClick();
 assert.ok(!button('Find album'));assert.ok(!button('Identify All'));
 await button('Import snapshot').props.onClick();
 assert.ok(button('Find album'));
 assert.deepEqual(calls,[['/api/listening-history',undefined],['/api/listening-history/preview',{}],['/api/listening-history/import',{checksum:'abc'}]]);
 assert.ok(button('Download confirmed CSV'));
 await button('Identify All').props.onClick();
 assert.deepEqual(calls.at(-1),['/api/listening-history/identify',{checksum:'abc',online:false,mode:'all'}]);
 assert.ok(!fs.readFileSync('web/src/App.tsx','utf8').includes('LastfmSettings'));
})().catch(e=>{console.error(e);process.exitCode=1});
