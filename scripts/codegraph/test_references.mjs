import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { build, read, search, related, audit, exportGraph } from './knowledge.mjs';
import { markdownReferences, classifyDocument } from './references.mjs';
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cg-integration-'));
  const put=(p,text)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,text);};
  put('codegraph/knowledge/topics/start.md','# Start\n');
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const edges=(p='codegraph/knowledge/topics/start.md')=>related(p,{limit:100},root);
  return {root,put,edges};
}
test('code fences, shell tests, inline examples and comments are not Wiki edges',()=>{
  const source=['# Test','```bash','[[ shell ]]','```','~~~text','[[ fenced ]]','~~~','`[[ inline ]]`','<!-- [[ hidden ]] -->','\\[[ escaped ]]','[[real]]'].join('\n');
  assert.deepEqual(markdownReferences(source).map(r=>r.raw),['real']);
});
test('long and quoted fences preserve exact line coordinates',()=>{
  const rows=markdownReferences('````md\n```\n[[hidden]]\n````\n> ```bash\n> [[hidden]]\n> ```\n[[real]]');
  assert.deepEqual(rows,[{raw:'real',line:8,kind:'wiki-link'}]);
});
test('multiline HTML comments do not create edges',()=>{
  assert.deepEqual(markdownReferences('<!--\n[[hidden]]\n-->\n[[real]]').map(r=>r.line),[4]);
});
test('dot-prefixed redacted summaries are indexed, raw configs and hidden trees are not',t=>{
  const {root,put,edges}=fixture(t);
  put('codegraph/knowledge/sources/.env.example.summary.md','# safe summary\nkeys only');
  put('codegraph/knowledge/sources/.env','secret');put('codegraph/knowledge/sources/.hidden/secret.md','secret');
  put('codegraph/knowledge/topics/start.md','# Start\n[[sources/.env.example.summary]]\n[summary](../sources/.env.example.summary.md)');
  assert.equal(search('keys only',{},root).length,1);assert.equal(search('secret',{},root).length,0);
  assert.equal(edges().length,2);assert.ok(edges().every(e=>e.resolved===1));
});
test('qualified merged aliases resolve without copying retired pages',t=>{
  const {root,put,edges}=fixture(t);put('codegraph/knowledge/knowledge-policy.md','# policy');
  put('codegraph/migration/manifest.json',JSON.stringify({records:[{source:'vault/wiki/topics/wiki-links.md',target:'codegraph/knowledge/knowledge-policy.md',action:'merged-control'}]}));
  put('codegraph/knowledge/topics/start.md','[[topics/wiki-links]]\n[[wiki-links]]\n[[codegraph/knowledge/topics/wiki-links.md]]');
  assert.equal(edges().length,3);assert.ok(edges().every(e=>e.resolution==='alias'));
});
test('policy-only alias change invalidates the index',t=>{
  const {root,put,edges}=fixture(t);put('codegraph/knowledge/topics/start.md','[[old]]');const before=build(root);
  put('codegraph/reference-policy.json',JSON.stringify({aliases:{old:{target:'codegraph/knowledge/topics/start.md',reason:'reviewed rename'}}}));
  assert.notEqual(build(root).source_fingerprint,before.source_fingerprint);assert.equal(edges()[0].resolution,'alias');
});
test('an alias to a missing target stays unresolved',t=>{
  const {put,edges}=fixture(t);put('codegraph/knowledge/topics/start.md','[[old]]');
  put('codegraph/reference-policy.json',JSON.stringify({aliases:{old:{target:'codegraph/knowledge/missing.md',reason:'broken'}}}));
  assert.equal(edges()[0].resolved,0);
});
test('root glossary is searchable and nested consumer references resolve to it',t=>{
  const {root,put,edges}=fixture(t),source='docs/agents/domain.md';
  put('GLOSSARY.md','# Glossary\nCanonicalGlossaryTerm');put(source,'Read `GLOSSARY.md`.');
  assert.equal(search('CanonicalGlossaryTerm',{},root)[0].path,'GLOSSARY.md');
  const row=edges(source)[0];assert.equal(row.target,'GLOSSARY.md');assert.equal(row.resolution,'local-document');assert.equal(row.resolved,1);
});
test('historical glossary citations resolve through an audited rename without rewriting evidence',t=>{
  const {root,put,edges}=fixture(t),source='codegraph/knowledge/history/legacy.md';
  put('GLOSSARY.md','# Glossary');
  put('codegraph/reference-policy.json',JSON.stringify({aliases:{CONTEXT:{target:'GLOSSARY.md',reason:'reviewed glossary rename'}}}));
  const body='---\nsources:\n  - CONTEXT.md\n---\nRead `CONTEXT.md`.\n[glossary](/CONTEXT.md)';put(source,body);
  const rows=edges(source);assert.equal(rows.length,3);
  assert.ok(rows.every(row=>row.target==='GLOSSARY.md'&&row.resolution==='alias'&&row.resolved===1));
  assert.equal(fs.readFileSync(path.join(root,source),'utf8'),body);assert.equal(fs.existsSync(path.join(root,'CONTEXT.md')),false);
});
test('imported reference keeps repository and commit instead of resolving a platform name collision',t=>{
  const {put,edges}=fixture(t);const source='codegraph/knowledge/sources/upstream/page.md';
  put('scripts/check.py','print(1)');put(source,'---\nsource_repo: upstream\nsource_commit: abc1234\nsource_path: scripts/check.py\n---\n` scripts/check.py `');
  const row=edges(source)[0];assert.equal(row.resolution,'external');assert.equal(row.repository,'upstream');assert.equal(row.commit,'abc1234');assert.equal(row.resolved,0);
});
test('explicit research scope overrides colliding local paths',t=>{
  const {put,edges}=fixture(t),source='docs/research/upstream.md';put('frontend/src/a.ts','code');put(source,'`frontend/src/a.ts`');
  put('codegraph/reference-policy.json',JSON.stringify({external_scopes:[{source,prefixes:['frontend/'],repository:'upstream',commit:'abc1234'}]}));
  assert.equal(edges(source)[0].resolution,'external');
});
test('imported Wiki links never guess among other repositories',t=>{
  const {put,edges}=fixture(t),source='codegraph/knowledge/sources/one/wiki/index.md';
  put(source,'[[other]]');put('codegraph/knowledge/sources/two/wiki/other.md','# wrong repository');
  assert.equal(edges(source)[0].resolved,0);
});
test('nonlocal duplicate Wiki names are ambiguous, not first-match wins',t=>{
  const {put,edges}=fixture(t);put('codegraph/knowledge/topics/start.md','[[duplicate]]');put('docs/one/duplicate.md','# one');put('docs/two/duplicate.md','# two');
  assert.equal(edges()[0].resolution,'ambiguous');assert.equal(edges()[0].candidates.length,2);
});
test('Markdown relative links decode Unicode, spaces and balanced parentheses',t=>{
  const {put,edges}=fixture(t);put('codegraph/knowledge/topics/报告 (甲).md','# Report');
  put('codegraph/knowledge/topics/start.md','[report](<报告 (甲).md>)\n[encoded](%E6%8A%A5%E5%91%8A%20%28%E7%94%B2%29.md)');
  assert.equal(edges().length,2);assert.ok(edges().every(e=>e.resolved===1));
});
test('Markdown links support titles, reference definitions and same-file anchors',t=>{
  const {put,edges}=fixture(t);put('codegraph/knowledge/topics/target.md','# Target');
  put('codegraph/knowledge/topics/start.md','[title](target.md "A title")\n[named][dest]\n[dest]: target.md\n[self](#section)');
  assert.equal(edges().length,3);assert.ok(edges().every(e=>e.resolved===1));assert.equal(edges().find(e=>e.selector).selector.verification,'not_checked');
});
test('file lines and symbols remain separate from target existence',t=>{
  const {put,edges}=fixture(t);put('backend/a.py','def example():\n    pass\n');
  put('codegraph/knowledge/topics/start.md','`backend/a.py:1-2`\n`backend/a.py::example`\n`backend/a.py:999`');
  const rows=edges();assert.ok(rows.every(e=>e.resolved===1));assert.deepEqual(rows.map(e=>e.selector.verification),['range_exists','not_checked','out_of_range']);
});
test('strict audit rejects current out-of-range selectors',t=>{
  const {root,put}=fixture(t);put('backend/a.py','code');put('codegraph/knowledge/topics/start.md','---\nstatus: current-summary\n---\n`backend/a.py:999`');
  assert.equal(audit(root).status,'FAIL');
});
test('globs and braces resolve to actual files without a shell',t=>{
  const {put,edges}=fixture(t);put('frontend/A.tsx','A');put('frontend/B.tsx','B');put('backend/tests/test_a.py','code');
  put('codegraph/knowledge/topics/start.md','`frontend/{A,B}.tsx`\n`backend/**/test_*.py`\n`backend/absent*.py`');
  assert.deepEqual(edges().map(e=>e.resolution),['pattern','pattern','pattern-missing']);assert.equal(edges()[0].match_count,2);
});
test('pattern results disclose truncation while retaining the full count',t=>{
  const {put,edges}=fixture(t);for(let i=0;i<55;i++)put(`backend/f${i}.py`,'code');put('codegraph/knowledge/topics/start.md','`backend/*.py`');
  const row=edges()[0];assert.equal(row.match_count,55);assert.equal(row.matches.length,50);assert.equal(row.matches_truncated,true);
});
test('retired target references are never rewritten to unrelated replacement files',t=>{
  const {put,edges}=fixture(t);put('codegraph/knowledge/topics/start.md','`backend/old/a.py`');
  put('codegraph/reference-policy.json',JSON.stringify({retired_paths:[{path:'backend/old',reason:'explicit retirement',evidence:'docs/retirement.md'}]}));
  assert.equal(edges()[0].resolution,'retired-target');assert.equal(edges()[0].resolved,0);assert.equal(edges()[0].target,'backend/old/a.py');
});
test('existing targets are not hidden by an old retirement policy',t=>{
  const {put,edges}=fixture(t);put('codegraph/knowledge/topics/start.md','`backend/old/a.py`');put('backend/old/a.py','code');
  put('codegraph/reference-policy.json',JSON.stringify({retired_paths:[{path:'backend/old',reason:'retired'}]}));
  assert.equal(edges()[0].resolution,'local-file');
});
test('local runtime output does not affect graph fingerprint',t=>{
  const {root,put,edges}=fixture(t);put('codegraph/knowledge/topics/start.md','`backend/.venv/bin/python`\n`frontend/test-results/output.md`\n`backend/.env`');const before=build(root);
  put('backend/.venv/bin/python','local');put('frontend/test-results/output.md','local');put('backend/.env','secret');
  assert.equal(build(root).source_fingerprint,before.source_fingerprint);assert.ok(edges().every(e=>e.resolution==='local-artifact'));
});
test('renamed index archive resolves relative links using its recorded logical path',t=>{
  const {put,edges}=fixture(t),source='codegraph/knowledge/history/old/index.md';put(source,'[page](topics/start.md)');
  put('codegraph/reference-policy.json',JSON.stringify({documents:{[source]:{status:'historical',logical_path:'codegraph/knowledge/index.md',reason:'exact archive'}}}));
  assert.equal(edges(source)[0].target,'codegraph/knowledge/topics/start.md');
});
test('historical applicability and Markdown ADR supersession beat Accepted prose',()=>{
  assert.equal(classifyDocument('docs/adr/a.md','- Status: **Superseded by ADR-0034**').status,'historical');
  assert.equal(classifyDocument('docs/a.md','> **Historical target applicability.**\nStatus: **Accepted planning decision**').status,'historical');
});
test('accepted metadata is not overwritten by topics directory classification',()=>{
  assert.equal(classifyDocument('codegraph/knowledge/topics/a.md','---\nstatus: accepted\n---\n# A').status,'accepted');
});
test('mixed-version topics stay reference summaries, not current authority',()=>{
  assert.equal(classifyDocument('codegraph/knowledge/topics/a.md','# A').status,'reference-summary');
});
test('search ranks current summary before matching dated evidence',t=>{
  const {root,put}=fixture(t);put('docs/verification/a.md','# alpha\nalpha '.repeat(50));put('codegraph/knowledge/current/a.md','---\nstatus: current-summary\n---\n# Current\nalpha');
  assert.equal(search('alpha',{limit:1},root)[0].status,'current-summary');
});
test('superseded ADR and qualified historical notice are excluded by default',t=>{
  const {root,put}=fixture(t);put('docs/adr/old.md','- Status: **Superseded by ADR-0034**\nold-template-only');
  assert.equal(search('old-template-only',{},root).length,0);assert.equal(search('old-template-only',{include_history:true},root).length,1);
});
test('YAML decisions keep explicit status, metadata and source links',t=>{
  const {root,put,edges}=fixture(t),p='codegraph/knowledge/decisions/one.yaml';
  put(p,'title: Decision\nstatus: accepted\nsources:\n  - codegraph/knowledge/topics/start.md\n');
  assert.equal(read(p,{},root).status,'accepted');assert.equal(edges(p)[0].line,4);assert.equal(edges(p)[0].resolved,1);
});
test('structure identifiers resolve to the record and are not parsed as paths or line selectors',t=>{
  const {put,edges}=fixture(t),p='codegraph/knowledge/sources/external-reference-structured-indexes.json';
  put(p,JSON.stringify({error_codes:[{code:'123',source_ref:'upstream.json',knowledge_ref:'knowledge:rcs:error_code:123'}],cases:[]},null,2));
  const row=edges(p)[0];assert.equal(row.resolution,'structured-record');assert.equal(row.selector.value,'knowledge:rcs:error_code:123');assert.equal(row.upstream_source_ref,'upstream.json');
});
test('duplicate structured knowledge IDs fail instead of selecting an arbitrary record',t=>{
  const {root,put}=fixture(t);put('codegraph/knowledge/sources/external-reference-structured-indexes.json',JSON.stringify({error_codes:[{knowledge_ref:'knowledge:x'},{knowledge_ref:'knowledge:x'}]}));
  assert.throws(()=>build(root),/Duplicate knowledge identifier/);
});
test('unknown knowledge identifiers remain explicit gaps',t=>{
  const {root,put,edges}=fixture(t);put('docs/data.json','{"knowledge_ref":"knowledge:missing:123"}');
  assert.equal(edges('docs/data.json')[0].resolution,'identifier-unresolved');assert.equal(audit(root).actionable_references,1);
});
test('symlinked intermediate document roots and source targets are not read',t=>{
  const {root,put,edges}=fixture(t);fs.symlinkSync(os.tmpdir(),path.join(root,'docs'));
  put('codegraph/knowledge/topics/start.md','`backend/link.py`');fs.mkdirSync(path.join(root,'backend'));fs.symlinkSync('/etc/passwd',path.join(root,'backend/link.py'));
  assert.equal(build(root).documents,1);assert.equal(edges()[0].resolved,0);
});
test('symlinked cache directories fail closed',t=>{
  const {root}=fixture(t);fs.symlinkSync(os.tmpdir(),path.join(root,'.codegraph'));assert.throws(()=>build(root),/Unsafe cache/);
});
test('encoded traversal and oversized brace patterns are not executed',t=>{
  const {put,edges}=fixture(t);put('codegraph/knowledge/topics/start.md','[bad](../../../../../etc/passwd)\n`backend/{a,b,c,d,e,f,g,h,i,j,k,l,m}/{a,b,c,d,e,f,g,h,i,j,k,l,m}.py`');
  assert.ok(edges().every(e=>e.resolution==='invalid'));
});
test('v1 disposable database rebuilds safely into schema v2',t=>{
  const {root}=fixture(t);fs.mkdirSync(path.join(root,'.codegraph'));
  const db=new DatabaseSync(path.join(root,'.codegraph/knowledge.db'));db.exec("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);INSERT INTO meta VALUES ('schema','1'); CREATE TABLE documents(path TEXT)");db.close();
  assert.equal(build(root).integrity,'ok');assert.equal(build(root).documents,1);
});
test('related paging is bounded, stable and covers all references',t=>{
  const {root,put}=fixture(t);put('codegraph/knowledge/topics/start.md','[[one]]\n[[two]]\n[[three]]');const p='codegraph/knowledge/topics/start.md';
  const first=related(p,{limit:2},root),second=related(p,{limit:2,offset:2},root);assert.equal(first.length+second.length,3);assert.notEqual(first[0].raw_target,second[0].raw_target);
  assert.throws(()=>related(p,{offset:-1},root));
});
test('export retains a stable edge envelope and distinct relation kinds',t=>{
  const {root,put}=fixture(t);put('codegraph/knowledge/topics/start.md','[[missing]]');exportGraph(root);
  const rows=fs.readFileSync(path.join(root,'codegraph/snapshots/documents.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.find(r=>r.kind==='edge').relation,'wiki-link');assert.ok(rows.filter(r=>r.kind==='document').every(r=>Object.hasOwn(r,'status_reason')));
});
test('current missing links fail strict audit; historical gaps remain visible',t=>{
  const {root,put}=fixture(t);put('codegraph/knowledge/topics/start.md','---\nstatus: current-summary\n---\n[[missing]]');assert.equal(audit(root).status,'FAIL');
  put('codegraph/knowledge/topics/start.md','---\nstatus: historical\n---\n[[missing]]');const result=audit(root);assert.equal(result.status,'PASS');assert.equal(result.issues.length,1);
});
test('overlong queries are rejected instead of silently dropping constraints',t=>{
  const {root}=fixture(t);assert.throws(()=>search(Array.from({length:13},(_,i)=>'word'+i).join(' '),{},root),/12 terms/);
});

test('documented unavailable frozen inventory stays unresolved and disclosed without a fake local target',t=>{
  const {root,put,edges}=fixture(t),source='docs/adr/one.md';
  put(source,'- Status: **Accepted**\nInventory: `docs/old.md` @ `abcdef0`');
  put('codegraph/reference-policy.json',JSON.stringify({reference_dispositions:[{source,target:'docs/old.md',resolution:'historical-source-unavailable',reason:'GitHub ref lookup 404; frozen citation only',evidence:'docs/audit.md'}]}));
  const row=edges(source)[0]; assert.equal(row.resolved,0); assert.equal(row.resolution,'historical-source-unavailable');
  const report=audit(root); assert.equal(report.status,'PASS'); assert.equal(report.issues.length,1);
  put('docs/old.md','# Recovered inventory');assert.equal(edges(source)[0].resolution,'local-document');
});

test('curated source revision is exposed in cited retrieval metadata',t=>{
  const {root,put}=fixture(t);put('codegraph/knowledge/current/a.md','---\nstatus: current-summary\nverified_source_commit: abc1234\n---\n# Curated\nrevision-evidence');
  assert.equal(search('revision-evidence',{},root)[0].verified_source_commit,'abc1234');
});

test('a missing imported relative source is scoped upstream, not to the platform root',t=>{
  const {put,edges}=fixture(t),source='codegraph/knowledge/sources/one/wiki/start.md';
  put(source,'---\nsource_repo: external-project\nsource_commit: abc1234\nsource_path: wiki/start.md\n---\n[upstream](../scripts/helper.py)');
  const row=edges(source)[0]; assert.equal(row.resolution,'external');assert.equal(row.upstream_path,'scripts/helper.py');assert.equal(row.resolved,0);
});
test('bare artifact naming patterns are disclosed as unscoped literals, not missing repo files',t=>{
  const {put,edges}=fixture(t);put('codegraph/knowledge/topics/start.md','`*_用例设计_v*.md`');
  assert.equal(edges()[0].resolution,'unscoped-literal');assert.equal(edges()[0].resolved,0);
});
