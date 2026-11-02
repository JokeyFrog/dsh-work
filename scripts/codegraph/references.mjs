/** Bounded, syntax-aware evidence references. No network, shell expansion or source writes.
 * This deliberately indexes Markdown links + path literals, not arbitrary code/string contents.
 * Resolution proves a local target exists; selectors and external revisions are separate claims.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT_NAMES = '(?:src|web|tests|native|assets|vendor|agent|codegraph|docs|backend|frontend|infra|deploy|scripts|execution-plans|reports|\\.agents)';
const ROOT_PATH = new RegExp(`^${ROOT_NAMES}/`);
const LOCAL_STATE = /(?:^|\/)(?:\.runtime|\.venv|venv|node_modules|test-results|playwright-report|__pycache__)(?:\/|$)|(?:^|\/)\.env(?:\.[^/]*)?$/;
const isLocalState = value => /(?:^|\/)\.DS_Store$/.test(value) || (!/\.summary(?:\.md)?$/.test(value) && LOCAL_STATE.test(value));
const excludedDirs = new Set(['.git', '.codegraph', '.runtime', '.venv', 'venv', 'node_modules', '__pycache__', '.pytest_cache', 'lib', 'dist', 'test-results', 'playwright-report']);
const clean = s => String(s).trim().replace(/^['"]|['"]$/g, '');
const norm = s => path.posix.normalize(s);
const escaped = (s, at) => { let n=0; while (at>0 && s[--at]==='\\') n++; return n%2===1; };

export function frontmatter(body) {
  const lines=body.split('\n'), fields={}, references=[];
  if (lines[0].replace(/\r$/, '')!=='---') return {fields, references, end:0};
  let key='', end=lines.findIndex((l,i)=>i>0 && /^(---|\.\.\.)\s*$/.test(l));
  if (end<0) return {fields, references, end:0};
  lines.slice(1,end).forEach((line,i)=>{
    const m=line.match(/^([\w-]+):\s*(.*)$/);
    if(m){ key=m[1]; fields[key]=clean(m[2]); }
    const item=line.match(/^\s+-\s+(.+)$/);
    if(item && ['sources','related','superseded_by'].includes(key)) references.push({raw:clean(item[1]),line:i+2,kind:'metadata-ref'});
  });
  return {fields,references,end:end+1};
}

export function classifyDocument(relative, body, policy={}) {
  const {fields:f}=frontmatter(/\.ya?ml$/.test(relative)?'---\n'+body+'\n---':body), header=body.slice(0,10000);
  const explicit=(f.status || header.match(/^(?:-\s*)?Status:\s*\*?\*?([^\n*]+)/mi)?.[1] || '').toLowerCase();
  let status='reference', reason='reference_only';
  if (/\/history\/|\/archive\/|query-workflow-history\.md$/.test(relative)) {status='historical';reason='history_collection';}
  else if (/^(deprecated|retired|superseded|historical)/.test(explicit) || /^>\s*\*\*Historical target applicability\./m.test(header)) {status='historical';reason='explicit_retirement_notice';}
  else if (/\/proposals\//.test(relative) || /^(proposed|proposal|draft|pending)/.test(explicit)) {status='proposal';reason='unapproved_proposal';}
  else if (/^docs\/(validation|verification)\/|^execution-plans\/|^reports\//.test(relative)) {status='evidence';reason='dated_evidence_not_current_acceptance';}
  else if (/^(accepted|current)/.test(explicit)) {status=explicit.startsWith('accepted')?'accepted':explicit;reason='declared_status_not_runtime_verification';}
  else if (/^codegraph\/knowledge\/topics\//.test(relative)) {status='reference-summary';reason='mixed_version_summary_read_sources';}
  const override=policy.documents?.[relative];
  if(override?.status){status=override.status;reason=override.reason;}
  return {status,metadata:{status_reason:reason,updated:f.updated||f.created||null, verified_source_commit:f.verified_source_commit||null,
    provenance:f.source_path?{repository:f.source_repo||null,commit:f.source_commit||null,path:f.source_path,sha256:f.source_sha256||null,raw_content_copied:f.raw_content_copied!=='false'}:null,
    superseded_by:override?.superseded_by||[],logical_path:override?.logical_path||relative}};
}

// Never follow symlinks, including intermediate path components or the cache directory.
export function safeLocal(root, relative) {
  if (!relative || path.posix.isAbsolute(relative) || /^[A-Za-z]:/.test(relative)) return false;
  const parts=norm(relative).split('/');
  if(parts[0]==='..') return false;
  let current=root;
  try {for(const part of parts){current=path.join(current,part);if(fs.lstatSync(current).isSymbolicLink())return false;}return true;} catch{return false;}
}
export function projectPaths(root) {
  const found=[];
  function visit(relative){
    if(!safeLocal(root,relative))return;
    const st=fs.lstatSync(path.join(root,relative));
    if(st.isDirectory()){
      if(excludedDirs.has(path.posix.basename(relative)))return;
      found.push(relative+'/');
      for(const name of fs.readdirSync(path.join(root,relative)).sort())visit(relative+'/'+name);
    }else if(st.isFile()&&!isLocalState(relative))found.push(relative);
  }
  for(const name of fs.readdirSync(root).sort())if(!excludedDirs.has(name))visit(name);
  return found;
}

// Keep newline coordinates intact while skipping fenced/indented code and HTML comments.
export function markdownReferences(body) {
  const out=[], fm=frontmatter(body), definitions=new Map(), uses=[];
  for(const r of fm.references) {
    const w=r.raw.match(/^\[\[([^\]]+)\]\]$/);
    out.push({...r,raw:w?w[1].split('|')[0]:r.raw,kind:w?'wiki-link':r.kind});
  }
  let fence=null,comment=false;
  body.split('\n').forEach((original,i)=>{
    if(i<fm.end)return;
    const marker=original.replace(/^(?: {0,3}> ?)+/,'').match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if(fence){if(marker&&marker[1][0]===fence.char&&marker[1].length>=fence.length&&!marker[2].trim())fence=null;return;}
    if(marker){fence={char:marker[1][0],length:marker[1].length};return;}
    if(/^( {4}|\t)/.test(original))return;
    let line='';
    for(let p=0;p<original.length;){
      if(comment){const end=original.indexOf('-->',p);if(end<0)return;comment=false;p=end+3;}
      else {const start=original.indexOf('<!--',p);if(start<0){line+=original.slice(p);break;}line+=original.slice(p,start);comment=true;p=start+4;}
    }
    const def=line.match(/^ {0,3}\[([^\]]+)\]:\s*(<[^>]+>|\S+)(?:\s+["'(].*)?$/);
    if(def){definitions.set(def[1].trim().toLowerCase(),{raw:def[2].replace(/^<|>$/g,''),line:i+1,kind:'markdown-link'});return;}
    // Extract code path literals, mask all code spans before looking for Wiki/Markdown links.
    let prose='';
    for(let p=0;p<line.length;){
      if(line[p]==='`'&&!escaped(line,p)){
        let n=1;while(line[p+n]==='`')n++;
        let end=line.indexOf('`'.repeat(n),p+n);
        while(end>=0&&(line[end-1]==='`'||line[end+n]==='`'))end=line.indexOf('`'.repeat(n),end+n);
        if(end>=0){
          const literal=line.slice(p+n,end).trim();
          if(isPathLiteral(literal)) {
            const tokens=literal.split(/\s+/);
            if(tokens.length>1 && tokens.every(t=>ROOT_PATH.test(t)||/^--?[a-zA-Z][\w-]*(?:=[^\s]+)?$/.test(t))) {
              for(const raw of tokens.filter(t=>ROOT_PATH.test(t)))out.push({raw,line:i+1,kind:'source-ref'});
            } else {
              const command=/^(?:[^\s]+\.(?:py|sh|mjs)\s+(?:\.\.\.|--?\w)|[^\s]*\/(?:pnpm|npm|yarn)\s+(?:run|exec|test|build)\b)/.test(literal);
              out.push({raw:literal,line:i+1,kind:command?'command-example':'source-ref'});
            }
          }
          prose+=' '.repeat(end+n-p);p=end+n;continue;
        }
      }
      prose+=line[p++];
    }
    for(const m of prose.matchAll(/\[\[([^\]\n]+)\]\]/g)) if(!escaped(prose,m.index))out.push({raw:m[1].split('|')[0],line:i+1,kind:'wiki-link'});
    // Balanced destinations handle spaces in <...>, parentheses in filenames and optional titles.
    const pattern=/!?\[([^\[\]]*)\]\(/g;
    for(const m of prose.matchAll(pattern)){
      if(escaped(prose,m.index))continue;
      const start=m.index+m[0].length;let p=start,depth=0,angle=prose[p]==='<';
      if(angle)p++;
      const begin=p;
      for(;p<prose.length;p++){
        if(escaped(prose,p))continue;
        if(angle&&prose[p]==='>')break;
        if(!angle){if(prose[p]==='(')depth++;if(prose[p]===')'){if(depth===0)break;depth--;}if(/\s/.test(prose[p])&&depth===0)break;}
      }
      if(!angle && /\s/.test(prose[p]||'')) {
        const close=prose.indexOf(')',p), tail=close>=0?prose.slice(p,close):'';
        if(close>=0&&!/^\s+["']/.test(tail) && /\.[a-z0-9]+$/i.test(prose.slice(begin,close)))p=close;
      }
      if(p<prose.length)out.push({raw:prose.slice(begin,p).replace(/\\([\\() ])/g,'$1'),line:i+1,kind:'markdown-link'});
    }
    for(const m of prose.matchAll(/\[([^\[\]]+)\]\[([^\[\]]*)\]/g))if(!escaped(prose,m.index))uses.push({key:(m[2]||m[1]).trim().toLowerCase(),line:i+1});
  });
  for(const u of uses){const d=definitions.get(u.key);if(d)out.push({...d,line:u.line});}
  return out;
}
function isPathLiteral(raw){return raw.length<1500&&!/[\n\r]/.test(raw)&&(ROOT_PATH.test(raw)||/^\.\.?\//.test(raw)||/^(?:AGENTS|CLAUDE|CONTEXT|GLOSSARY|README|CHANGELOG|PROGRESS)\.md(?::|$)/.test(raw)||/^[^\s/]+\.(?:md|mdc|json|ya?ml|py|tsx?)(?::|$)/.test(raw));}
function splitSelector(raw) {
  let target=raw.trim(), selector=null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[A-Za-z]:[\\/]/.test(target)) return {target,selector};
  const match=target.match(/(?:::([^#]+)|:(\d+(?:[–-]\d+)?(?:,\d+(?:[–-]\d+)?)*)|#(.+))$/);
  if(match){selector={kind:match[1]?'symbol':match[2]?'lines':'anchor',value:match[1]||match[2]||match[3],verification:'not_checked'};target=target.slice(0,match.index);}
  try {target=decodeURIComponent(target);}catch{return {target,selector,invalid:true};}
  return {target,selector};
}
function globRegex(pattern) {
  if(pattern.length>1500)throw new Error('Reference pattern too long');
  let out='^';
  for(let i=0;i<pattern.length;i++){
    const c=pattern[i];
    if(c==='*'){if(pattern[i+1]==='*'){i++;if(pattern[i+1]==='/'){i++;out+='(?:.*/)?';}else out+='.*';}else out+='[^/]*';}
    else if(c==='?')out+='[^/]';
    else out+=c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  }
  return new RegExp(out+'$');
}
function expandBraces(pattern) {
  let values=[pattern];
  for(let step=0;step<5;step++){
    const next=[];let changed=false;
    for(const v of values){const m=v.match(/\{([^{}]+)\}/);if(m){changed=true;for(const part of m[1].split(','))next.push(v.slice(0,m.index)+part+v.slice(m.index+m[0].length));}else next.push(v);}
    if(next.length>128)throw new Error('Reference brace expansion exceeds 128');
    values=next;if(!changed)return values;
  }
  throw new Error('Reference brace nesting exceeds limit');
}

export function collectLinks(docs, root, policy={}, migration={records:[]}) {
  const docPaths=new Set(docs.map(d=>d.path)), names=new Map(), all=projectPaths(root), files=new Set(all.map(p=>p.replace(/\/$/,''))), aliases=new Map();
  for(const d of docs){const stem=path.posix.basename(d.path,path.posix.extname(d.path));if(!names.has(stem))names.set(stem,[]);names.get(stem).push(d.path);}
  for(const r of migration.records||[])if(r.action==='merged-control'&&docPaths.has(r.target)){
    const relative=r.source.replace(/^vault\/wiki\//,'').replace(/\.md$/,'');
    for(const key of [relative,path.posix.basename(relative),'codegraph/knowledge/'+relative])aliases.set(key,r.target);
  }
  for(const [key,value] of Object.entries(policy.aliases||{})){aliases.set(key,value.target);if(/^(topics|sources)\//.test(key))aliases.set('codegraph/knowledge/'+key,value.target);}
  const rows=new Map(), records=new Map();
  for(const d of docs)if(d.path==='codegraph/knowledge/sources/external-reference-structured-indexes.json') {
    const data=JSON.parse(d.body);
    for(const r of [...(data.error_codes||[]),...(data.cases||[])])if(r.knowledge_ref) {
      if(records.has(r.knowledge_ref))throw new Error(`Duplicate knowledge identifier: ${r.knowledge_ref}`);
      records.set(r.knowledge_ref,{path:d.path,source_ref:r.source_ref,record:r});
    }
  }
  for(const doc of docs){
    const logical=doc.metadata.logical_path, imported=doc.metadata.provenance;
    const importedRoot=logical.match(/^(codegraph\/knowledge\/sources\/[^/]+\/)/)?.[1];
    const refs=/\.(md|mdc)$/i.test(doc.path)?markdownReferences(doc.body):[];
    if(/\.ya?ml$/.test(doc.path))refs.push(...frontmatter('---\n'+doc.body+'\n---').references.map(r=>({...r,line:r.line-1})));
    for(const r of refs)if(r.kind==='metadata-ref'&&r.raw.startsWith('[[')){r.raw=r.raw.slice(2,-2).split('|')[0];r.kind='wiki-link';}
    for(const target of doc.metadata.superseded_by)refs.push({raw:target,line:Math.max(1,doc.body.split('\n').findIndex(l=>/Status:|状态|Historical target applicability/.test(l))+1),kind:'superseded-by'});
    // Structured local evidence fields are indexed without mining arbitrary JSON or YAML strings.
    if(/\.json$/.test(doc.path))doc.body.split('\n').forEach((line,i)=>{
      for(const m of line.matchAll(/"(knowledge_ref|source_file)"\s*:\s*("(?:[^"\\]|\\.)*")/g)){
        const raw=JSON.parse(m[2]);if(raw)refs.push({raw,line:i+1,kind:'structured-ref'});
      }
    });
    for(const ref of refs){
      const {target:raw,selector,invalid}=splitSelector(ref.raw);
      const e={source:doc.path,target:raw,kind:ref.kind,line:ref.line,resolved:0,resolution:'missing',raw_target:ref.raw,selector,source_status:doc.status};
      const finish=(resolution,target=raw,details={})=>{Object.assign(e,{resolution,target,...details});rows.set(JSON.stringify([e.source,e.raw_target,e.kind,e.line]),e);};
      if(invalid||raw.includes('\0')){finish('invalid');continue;}
      if(ref.kind==='command-example'){finish('command-example',ref.raw,{verification:'not_executed'});continue;}
      if(/^(https?:|mailto:|repo:)/i.test(raw)){finish('external',raw,{repository:null,verification:'not_fetched'});continue;}
      if(/^[a-z]+:\/\//i.test(raw)){finish('external',raw,{verification:'not_fetched'});continue;}
      if(isLocalState(raw)){finish('local-artifact');continue;}
      if(raw.includes('${')||/[<>]/.test(raw)||/YYYY|<slug>|<task/.test(raw)){finish('template');continue;}
      if(raw.startsWith('knowledge:')) {
        const record=records.get(raw);
        if(record)finish('structured-record',record.path,{resolved:1,selector:{kind:'record',value:raw,verification:'record_exists'},upstream_source_ref:record.source_ref});
        else finish('identifier-unresolved');
        continue;
      }
      const relocation=(policy.relocations||[]).find(r=>r.sources.includes(logical)&&raw.startsWith(r.from));
      if(relocation) {
        const relocated=raw.slice(relocation.from.length);
        if(docPaths.has(relocated)){finish('relocated',relocated,{resolved:1,reason:relocation.reason});continue;}
        const alias=aliases.get(relocated.replace(/\.md$/,''));
        if(alias&&docPaths.has(alias)){finish('alias',alias,{resolved:1,reason:'audited_relocation_and_alias'});continue;}
      }
      const scope=(policy.external_scopes||[]).find(s=>s.source===logical&&(s.prefixes||[]).some(p=>raw.startsWith(p)));
      if(scope){finish('external',raw,{repository:scope.repository,commit:scope.commit,reason:scope.reason,verification:'not_fetched'});continue;}
      const wiki=ref.kind==='wiki-link', stem=raw.replace(/\.md$/,'');
      // Inline "Source path" and upstream-relative fields belong to the recorded source repo.
      if(imported && !wiki && !raw.startsWith('codegraph/') && !raw.startsWith('.')){
        finish('external',raw,{repository:imported.repository,commit:imported.commit,verification:'provenance_only'});continue;
      }
      let candidates=[];
      if(wiki){
        const scopeRoot=importedRoot||'codegraph/knowledge/';
        candidates=[norm(path.posix.join(path.posix.dirname(logical),stem+'.md')),scopeRoot+stem+'.md',scopeRoot+'wiki/'+stem+'.md'];
        if(!importedRoot)candidates.push('codegraph/knowledge/topics/'+stem+'.md');
        if(raw.startsWith('codegraph/'))candidates.unshift(stem+'.md');
        const direct=candidates.find(p=>docPaths.has(p));
        if(direct){finish('local-document',direct,{resolved:1});continue;}
        const alias=aliases.get(stem);
        if(alias&&docPaths.has(alias)&&(!importedRoot||raw.startsWith('codegraph/')||policy.aliases?.[stem]?.allow_imported)) {finish('alias',alias,{resolved:1,reason:'audited_alias'});continue;}
        const local=(names.get(stem)||[]).filter(p=>importedRoot?p.startsWith(importedRoot):!p.includes('/sources/external-reference/')&&!p.includes('/history/'));
        if(local.length===1){finish('local-document',local[0],{resolved:1});continue;}
        if(local.length>1){finish('ambiguous',raw,{candidates:local});continue;}
        finish(doc.status==='historical'?'historical-missing':'missing');continue;
      }
      let target;
      if(raw==='')target=logical;
      else if(ROOT_PATH.test(raw)||raw.startsWith('.pipeline/'))target=norm(raw);
      else if(raw.startsWith('/'))target=norm(raw.slice(1));
      else target=norm(path.posix.join(path.posix.dirname(logical),raw));
      // Backtick references to root entrypoints are repository-relative; Markdown links are not.
      if(ref.kind==='source-ref'&&/^(?:AGENTS|CLAUDE|CONTEXT|GLOSSARY|README|CHANGELOG|PROGRESS)\.md$/.test(raw))target=raw;
      if(ref.kind==='metadata-ref'&&(files.has(raw)||aliases.has(stem)))target=raw;
      if(target.startsWith('../')||target==='..'){finish('invalid',target,{reason:'outside_project'});continue;}
      const alias=aliases.get(target.replace(/\.md$/,''));
      if(alias&&files.has(alias)){finish('alias',alias,{resolved:1,reason:'audited_alias'});continue;}
      if(ref.kind==='source-ref'&&!raw.includes('/')&&/[*?{}]/.test(raw)){finish('unscoped-literal',raw,{reason:'filename_pattern_without_explicit_scope'});continue;}
      if(/[*?{}]/.test(target)){
        try {const patterns=expandBraces(target).map(globRegex),matches=all.filter(p=>patterns.some(re=>re.test(p))).sort();finish(matches.length?'pattern':'pattern-missing',target,{resolved:Number(matches.length>0),matches:matches.slice(0,50),match_count:matches.length,matches_truncated:matches.length>50});}
        catch(err){finish('invalid',target,{reason:err.message});}continue;
      }
      if(files.has(target.replace(/\/$/,''))&&safeLocal(root,target)){
        const st=fs.lstatSync(path.join(root,target));
        if(selector?.kind==='lines'&&st.isFile()){
          const size=st.size;
          if(size<=2000000){const count=fs.readFileSync(path.join(root,target),'utf8').split('\n').length;selector.verification=selector.value.split(/[–,\-]/).every(n=>Number(n)>0&&Number(n)<=count)?'range_exists':'out_of_range';}
        }
        finish(st.isDirectory()?'local-directory':docPaths.has(target)?'local-document':'local-file',target,{resolved:1});continue;
      }
      if(imported && !wiki && raw.startsWith('.')) {
        finish('external',raw,{repository:imported.repository,commit:imported.commit,upstream_path:norm(path.posix.join(path.posix.dirname(imported.path),raw)),verification:'provenance_only',reason:'unavailable_upstream_relative_reference'});continue;
      }
      const disposition=(policy.reference_dispositions||[]).find(r=>r.source===logical&&r.target===raw);
      if(disposition){finish(disposition.resolution,target,{reason:disposition.reason,evidence:disposition.evidence});continue;}
      const retired=(policy.retired_paths||[]).find(r=>target===r.path||target.startsWith(r.path.replace(/\/$/,'')+'/'));
      if(retired){finish('retired-target',target,{reason:retired.reason,evidence:retired.evidence});continue;}
      const version=doc.body.split('\n')[ref.line-1]?.match(/@\s*`([a-f0-9]{7,40})`/i)?.[1];
      if(version){finish('historical-missing',target,{source_version:version,verification:'not_fetched'});continue;}
      if(ref.kind==='source-ref'&&!raw.includes('/')){finish('unscoped-literal',raw,{reason:'filename_mention_without_explicit_path'});continue;}
      finish(doc.status==='historical'?'historical-missing':doc.status==='evidence'?'evidence-missing':'missing',target);
    }
  }
  return [...rows.values()].sort((a,b)=>a.source.localeCompare(b.source,'en')||a.line-b.line||a.raw_target.localeCompare(b.raw_target,'en')||a.kind.localeCompare(b.kind,'en'));
}
