const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ts=require('../web/node_modules/typescript');
const code=ts.transpileModule(fs.readFileSync('web/src/Library.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const hooks={useState:v=>[typeof v==='function'?v():v,()=>{}],useRef:v=>({current:v}),useEffect(){},useLayoutEffect(){}};
let account;
const env={exports:{},location:{hash:'#library'},window:new EventTarget(),localStorage:{getItem:()=>null},require:n=>n==='react'?hooks:n==='react/jsx-runtime'?require('../web/node_modules/react/jsx-runtime'):n==='./Auth'?{getAccount:()=>null,useAccount:()=>account}:{}};
vm.runInNewContext(code,env);
function find(node) {
 if(Array.isArray(node))return node.map(find).find(Boolean);
 if(node?.type==='button'&&String(node.props.children).includes('Library diagnostics'))return node;
 if(node?.props)return find(node.props.children);
}
for(account of [{admin:true},{can_library_issues:true},{can_library_issues:false}]){
 const button=find(env.exports.default({}));
 assert.equal(!!button,!!(account.admin||account.can_library_issues));
 if(button){env.location.hash='#library';button.props.onClick();assert.equal(env.location.hash,'issues');}
}
