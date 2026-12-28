const assert = require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),ts=require('../web/node_modules/typescript');
const jsx=(type,props)=>({type,props});
const source=fs.readFileSync('web/src/AlbumAvailability.tsx','utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
for(const [status,monitored,label,expected] of [
 ['Downloaded',true,'View album',null],
 ['Partially downloaded',true,'Search for missing tracks','search'],
 ['Monitored but missing',true,'Search album','search'],
 ['Unmonitored',false,'Monitor and search','monitor'],
 ['Not in Lidarr',false,'Request Album','request'],
 [null,false,'Retry status check','retry']
]){
 const states=[0,{status,monitored},status?'':'Unknown'];
 let action=null;
 const env={exports:{},require:k=>k==='react'?{useState:()=>[states.shift(),()=>action='retry'],useEffect(){}}:{jsx,jsxs:jsx}};
 vm.runInNewContext(code,env);
 const tree=env.exports.default({id:'abc',busy:false,onRequest:()=>action='request',onSearch:m=>action=m?'monitor':'search'});
 const walk=n=>Array.isArray(n)?n.flatMap(walk):n?.props?[n,...walk(n.props.children)]:[];
 const link=walk(tree).find(n=>n.props.children===label);
 assert.ok(link,label);
 if(expected) link.props.onClick();else assert.equal(link.props.href,'#library/album/abc');
 assert.equal(action,expected);
}
