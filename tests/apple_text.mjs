import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from '../web/node_modules/typescript/lib/typescript.js'
const source=fs.readFileSync(new URL('../web/src/appleText.ts',import.meta.url),'utf8')
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
const {appleText}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
const header='Name\tArtist\tComposer\tAlbum\tTime\tLocation'
const line='"Test" – 🌴\tArtist\tOther\tRecord\t181\t/private'
for(const encoding of ['utf16le','utf8']){
const rows=appleText(Buffer.from(['\ufeff'+header,...Array(792).fill(line),'Last\tA\t\tB',''].join('\r'),encoding))
assert.equal(rows.length,793)
assert.deepEqual(rows[791],{title:'"Test" – 🌴',artist:'Artist',album:'Record',duration:181})
assert.equal(rows[792].title,'Last')
}
assert.throws(()=>appleText(Buffer.from('wrong file')))
assert.throws(()=>appleText(Buffer.from([header,...Array(10001).fill(line)].join('\n'))))
