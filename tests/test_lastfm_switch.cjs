const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict'), ts = require('../web/node_modules/typescript');
const jsx = (type, props) => ({type, props});
let slot = 0, saved = [], fail = false;
const state = ['', {enabled:false, configured:true, history_days:90, history_min_plays:2, history_max_suggestions:100, history_sort:'recent'}, '', false];
const request = async (path, options) => {
 assert.equal(path, '/api/settings/lastfm');
 assert.equal(options.method, 'PUT');
 const body = JSON.parse(options.body);
 saved.push(body);
 if (fail) throw Error('Save failed');
 const {api_key, ...result} = body;
 return result;
};
const deps = {react:{useEffect(){},useState(value){const index=slot++;return [state[index], next=>{state[index]=next;}];}}, 'react/jsx-runtime':{jsx,jsxs:jsx}, './api':{request}};
const env = {exports:{}, require:name=>deps[name]||{}, console};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('web/src/Discover.tsx','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,env);
function render(){slot=0;return env.exports.LastfmSettings();}
function walk(node,predicate){if(!node||typeof node!=='object')return null;if(predicate(node))return node;for(const child of [node.props?.children].flat(Infinity)){const found=walk(child,predicate);if(found)return found;}return null;}
const checkbox = tree => walk(tree,n=>n.type==='input'&&n.props.type==='checkbox');
const submit = tree => walk(tree,n=>n.type==='form').props.onSubmit({preventDefault(){}});
(async()=>{
 assert.equal(checkbox(render()).props.checked,false);
 checkbox(render()).props.onChange({target:{checked:true}});
 await submit(render());
 assert.equal(saved[0].enabled,true);
 assert.equal(saved[0].api_key,'');
 assert.equal(saved[0].history_days,90);
 checkbox(render()).props.onChange({target:{checked:false}});
 await submit(render());
 assert.equal(saved[1].enabled,false);
 assert.match(state[2],/Saved information is retained/);
 fail=true;
 checkbox(render()).props.onChange({target:{checked:true}});
 await submit(render());
 assert.equal(state[2],'Save failed');
 assert.equal(state[3],false);
 console.log('Last.fm opt-in, blank-key retention, disable and save-error feedback passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
