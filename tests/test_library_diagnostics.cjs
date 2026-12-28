const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('../web/node_modules/typescript');
const vm = require('node:vm');
const source = fs.readFileSync('web/src/LibraryIssues.tsx','utf8');
const component = source.slice(source.indexOf('function LibraryDiagnostics('));
const code = ts.transpileModule('export '+component, {compilerOptions:{
  jsx:ts.JsxEmit.ReactJSX, module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022
}}).outputText;
const env = {exports:{},require:()=>require('../web/node_modules/react/jsx-runtime')};
vm.runInNewContext(code,env);
const info = {plex_tracks:5,plex_checked_at:1,lidarr_tracks:6,lidarr_checked_at:Date.now()/1000,linked:3,imported:4,links:{manual:3},findings:{'Broken track association':1}};
let selected;
function render(admin) {
  return env.exports.LibraryDiagnostics({info,admin,lidarr:true,select:kind=>selected=kind});
}
const member=JSON.stringify(render(false));
assert.match(member,/Stale/);
assert.doesNotMatch(member,/settings\/tasks/);
info.plex_checked_at=Date.now()/1000;
const admin=render(true);
assert.match(JSON.stringify(admin),/settings\/tasks/);
assert.match(JSON.stringify(admin),/manual 3/);
function visit(node) {
  if(Array.isArray(node)) return node.forEach(visit);
  if(node?.type==='button' && node.key==='Broken track association') node.props.onClick();
  if(node?.props) visit(node.props.children);
}
visit(admin);
assert.equal(selected,'Broken track association');
console.log('Library diagnostics scan ages, role visibility, link totals and finding filter passed.');
