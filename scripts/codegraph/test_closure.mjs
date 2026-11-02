import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { audit, build, search, read, related, exportGraph } from './knowledge.mjs';
import { markdownReferences, classifyDocument } from './references.mjs';
import { referenceSummary } from './closure.mjs';
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const MANIFEST = 'codegraph/closure/manifest.json';
function fixture(t, raw = 'backend/retired.py', body = null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-closure-'));
  const source = 'codegraph/knowledge/topics/source.md';
  body ??= `# Source\n\n\`${raw}\`\n`;
  const put = (p, data) => { const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,data); };
  put(source, body);
  const manifest = {schema_version:'1.0', proofs:[{id:'p1',type:'git-delete',path:raw,commit:'a'.repeat(40),verification:'deletion_and_parent_object_verified'}],
    records:[{id:'CGC-test',source,raw_target:raw,kind:'source-ref',line:3,source_sha256:hash(body),source_status:classifyDocument(source,body).status,
      proof_id:'p1',resolution:'retired-target',reason:'Recorded deletion, not a missing current dependency.'}]};
  const save = () => put(MANIFEST,JSON.stringify(manifest));
  const edge = () => related(source,{limit:100},root)[0];
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return {root,source,raw,body,put,manifest,save,edge};
}
test('retirement is content-bound and remains unresolved, not a replacement implementation',t=>{
  const f=fixture(t); f.save(); const e=f.edge();assert.equal(e.resolution,'retired-target');assert.equal(e.resolved,0);
  assert.equal(e.closure_id,'CGC-test');assert.equal(e.current_authority,false);assert.equal(audit(f.root).open_local_gaps,0);
});
test('source text changes reopen a reviewed gap',t=>{
  const f=fixture(t);f.save();f.put(f.source,f.body+'New interpretation\n');assert.equal(f.edge().resolution,'closure-stale');assert.equal(audit(f.root).local_gap_gate,'FAIL');
});
test('source status promotion through policy invalidates a historical closure',t=>{
  const f=fixture(t);f.save();f.put('codegraph/reference-policy.json',JSON.stringify({documents:{[f.source]:{status:'accepted',reason:'new authority'}}}));
  assert.equal(f.edge().resolution,'closure-stale');assert.equal(audit(f.root).blocking_references,1);
});
test('a different occurrence cannot reuse an old receipt',t=>{
  const f=fixture(t);f.save();f.put('docs/new-reference.md',`# new\n\`${f.raw}\``);assert.equal(audit(f.root).open_local_gaps,1);
});
test('a restored real target wins over its historical retirement',t=>{
  const f=fixture(t);f.save();f.put(f.raw,'def restored(): pass');const e=f.edge();assert.equal(e.resolved,1);assert.equal(e.resolution,'local-file');assert.equal(e.closure_id,undefined);
});
test('unknown proof IDs cannot close a reference',t=>{
  const f=fixture(t);f.manifest.records[0].proof_id='unknown';f.save();assert.throws(()=>build(f.root),/unproven/);
});
test('closure types must match their proof types',t=>{
  const f=fixture(t);f.manifest.records[0].resolution='historical-document';f.save();assert.throws(()=>build(f.root),/proof type/);
});
test('duplicate reference records and proof IDs are rejected',t=>{
  const f=fixture(t);f.manifest.records.push({...f.manifest.records[0]});f.save();assert.throws(()=>build(f.root),/duplicate/);
  f.manifest.records.pop();f.manifest.proofs.push({...f.manifest.proofs[0]});f.save();assert.throws(()=>build(f.root),/Duplicate/);
});
test('unsupported and malformed manifests fail closed',t=>{
  const f=fixture(t);f.manifest.schema_version='999';f.save();assert.throws(()=>build(f.root),/Unsupported/);
  f.manifest.schema_version='1.0';f.manifest.proofs={};f.save();assert.throws(()=>build(f.root),/Malformed/);
});
function recovered(t) {
  const f=fixture(t,'docs/validation/research.md'),archive='codegraph/knowledge/history/recovered/research.md.txt';
  const content='# Original research\nunique_original_claim\n';f.put(archive,content);
  f.manifest.records[0].resolution='historical-document';f.manifest.proofs[0]={id:'p1',type:'git-archive',archive,commit:'b'.repeat(40),path:'docs/validation/research.md',blob:'c'.repeat(40),sha256:hash(content)};
  f.save();return {...f,archive,content};
}
test('recovered research resolves only to the original historical archive',t=>{
  const f=recovered(t),e=f.edge();assert.equal(e.resolution,'historical-document');assert.equal(e.target,f.archive);assert.equal(e.verification,'exact_historical_blob');
  assert.equal(e.historical_source.commit,'b'.repeat(40));assert.equal(e.current_authority,false);assert.equal(e.resolved,1);
});
test('recovered originals are searchable only with history enabled',t=>{
  const f=recovered(t);assert.equal(search('unique_original_claim',{},f.root).length,0);assert.equal(search('unique_original_claim',{include_history:true},f.root).length,1);
});
test('modified or missing recovered archives reopen the gap',t=>{
  const f=recovered(t);f.put(f.archive,f.content+'edited');assert.equal(f.edge().resolution,'closure-stale');
  fs.unlinkSync(path.join(f.root,f.archive));assert.equal(f.edge().resolution,'closure-stale');assert.equal(audit(f.root).open_local_gaps,1);
});
test('an archive symlink is never used as recovered evidence',t=>{
  const f=recovered(t);fs.unlinkSync(path.join(f.root,f.archive));fs.symlinkSync('/etc/passwd',path.join(f.root,f.archive));assert.equal(f.edge().resolution,'closure-stale');
});
test('archive hash updates invalidate the graph fingerprint',t=>{
  const f=recovered(t);const before=build(f.root);f.manifest.proofs[0].sha256='0'.repeat(64);f.save();assert.notEqual(build(f.root).source_fingerprint,before.source_fingerprint);assert.equal(f.edge().resolution,'closure-stale');
});
test('unavailable input is disclosed as not recovered, never resolved',t=>{
  const f=fixture(t,'docs/missing-evidence.md');f.manifest.records[0].resolution='documented-unavailable';f.manifest.proofs[0]={id:'p1',type:'unavailable',verification:'not_recovered'};f.save();
  const e=f.edge();assert.equal(e.resolved,0);assert.equal(e.evidence_available,false);assert.equal(e.verification,'not_recovered');assert.equal(audit(f.root).documented_unavailable_references,1);
});
test('external subtree scope is exact to its reviewed source occurrence',t=>{
  const f=fixture(t,'.agents/skills/external-agent');f.manifest.records[0].resolution='external';f.manifest.proofs[0]={id:'p1',type:'context',repository:'gitlab:team/agent',verification:'recorded_scope_not_fetched'};f.save();
  assert.equal(f.edge().repository,'gitlab:team/agent');f.put('docs/unreviewed.md','`.agents/skills/external-agent`');assert.equal(audit(f.root).open_local_gaps,1);
});
test('command examples and path lists no longer create combined fake filenames',()=>{
  const rows=markdownReferences('`scripts/check.py ... --require-release`\n`frontend/pnpm run build`\n`backend/app backend/tests`');
  assert.deepEqual(rows.map(r=>r.kind),['command-example','command-example','source-ref','source-ref']);assert.deepEqual(rows.slice(2).map(r=>r.raw),['backend/app','backend/tests']);
});
test('pytest path lists retain each evidence reference and exclude trailing flags', t => {
  const body = '`backend/tests/one.py backend/tests/missing.py -q`';
  assert.deepEqual(markdownReferences(body).map(({raw, kind}) => ({raw, kind})), [
    {raw: 'backend/tests/one.py', kind: 'source-ref'},
    {raw: 'backend/tests/missing.py', kind: 'source-ref'},
  ]);
  const f = fixture(t, 'backend/tests/one.py', body);
  f.put('backend/tests/one.py', '# present');
  assert.equal(audit(f.root).open_local_gaps, 1);
});
test('legitimate filenames with spaces remain path references',()=>{
  assert.deepEqual(markdownReferences('`docs/test report.md`').map(r=>r.raw),['docs/test report.md']);
  assert.equal(markdownReferences('`docs/test report.md`')[0].kind,'source-ref');
});
test('legacy control-plane metadata is repository-root scoped, not document-relative',t=>{
  const f=fixture(t);f.put(f.source,'---\nsources:\n  - .pipeline/old.json\n---\n# Source');
  assert.equal(f.edge().target,'.pipeline/old.json');assert.equal(f.edge().resolved,0);
});
test('macOS metadata remains a local artifact without reading contents',t=>{
  const f=fixture(t,'.agents/.DS_Store');f.put(f.raw,'sensitive_machine_metadata');assert.equal(f.edge().resolution,'local-artifact');assert.equal(search('sensitive_machine_metadata',{},f.root).length,0);
});
test('all-gap gate blocks new historical gaps while current-only semantics remain explicit',t=>{
  const f=fixture(t);f.put(f.source,'# source');f.put('codegraph/knowledge/history/past.md','`backend/missing.py`');
  const r=audit(f.root);assert.equal(r.status,'PASS');assert.equal(r.local_gap_gate,'FAIL');assert.equal(r.actionable_references,1);
});
test('strict-all CLI exits nonzero for an unclassified historical gap',t=>{
  const f=fixture(t),here=path.dirname(fileURLToPath(import.meta.url));
  for(const name of ['knowledge.mjs','references.mjs','closure.mjs'])f.put('scripts/codegraph/'+name,fs.readFileSync(path.join(here,name)));
  const run=spawnSync(process.execPath,[path.join(f.root,'scripts/codegraph/knowledge.mjs'),'audit','--strict-all'],{encoding:'utf8'});
  assert.equal(run.status,1);assert.equal(JSON.parse(run.stdout).local_gap_gate,'FAIL');
});
test('CLI invoked through a symlink still executes the strict gate', t => {
  const f = fixture(t), here = path.dirname(fileURLToPath(import.meta.url));
  for (const name of ['knowledge.mjs', 'references.mjs', 'closure.mjs']) {
    f.put('scripts/codegraph/' + name, fs.readFileSync(path.join(here, name)));
  }
  const link = path.join(f.root, 'cli.mjs');
  fs.symlinkSync(path.join(f.root, 'scripts/codegraph/knowledge.mjs'), link);
  const run = spawnSync(process.execPath, [link, 'audit', '--strict-all'], {encoding: 'utf8'});
  assert.equal(run.status, 1);
  assert.equal(JSON.parse(run.stdout).local_gap_gate, 'FAIL');
});
test('library import from stdin does not try to execute a CLI path', t => {
  const f = fixture(t), here = path.dirname(fileURLToPath(import.meta.url));
  for (const name of ['knowledge.mjs', 'references.mjs', 'closure.mjs']) {
    f.put('scripts/codegraph/' + name, fs.readFileSync(path.join(here, name)));
  }
  const run = spawnSync(process.execPath, ['--input-type=module', '-'], {
    cwd: f.root, encoding: 'utf8', input: "await import('./scripts/codegraph/knowledge.mjs'); console.log('imported')",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'imported');
});
test('closure export is deterministic and keeps historical proof details',t=>{
  const f=recovered(t);exportGraph(f.root);const file=path.join(f.root,'codegraph/snapshots/documents.jsonl'),first=fs.readFileSync(file,'utf8');exportGraph(f.root);
  assert.equal(fs.readFileSync(file,'utf8'),first);assert.ok(first.includes('exact_historical_blob'));
});
test('summary does not equate external and known unavailable evidence with open local defects',()=>{
  const r=referenceSummary([{resolution:'external'},{resolution:'documented-unavailable'},{resolution:'retired-pattern'},{resolution:'missing'}]);
  assert.equal(r.open_local_gaps,1);assert.equal(r.external_unverified_references,1);assert.equal(r.documented_unavailable_references,1);assert.equal(r.retired_references,1);
});

test('search and read expose evidence limitations beside citations',t=>{
  const f=fixture(t,'docs/absent.md');f.manifest.records[0].resolution='documented-unavailable';f.manifest.proofs[0]={id:'p1',type:'unavailable',verification:'not_recovered'};f.save();
  const found=search('Source',{},f.root)[0];assert.equal(found.reference_health.documented_unavailable_references,1);
  assert.equal(read(f.source,{},f.root).reference_health.documented_unavailable_references,1);
});
test('read exposes new unreviewed gaps without calling related first',t=>{
  const f=fixture(t);assert.equal(read(f.source,{},f.root).reference_health.open_local_gaps,1);
});
test('export metadata separates open local gaps from unverified external references',t=>{
  const f=fixture(t);f.put(f.source,'# Source\n[external](https://example.invalid/x)');exportGraph(f.root);
  const first=JSON.parse(fs.readFileSync(path.join(f.root,'codegraph/snapshots/documents.jsonl'),'utf8').split('\n')[0]);
  assert.equal(first.open_local_gaps,0);assert.equal(first.external_unverified_references,1);assert.equal(first.unresolved_links,1);
});
