/** Content-bound closure of reviewed references. Git proofs are checked by verify_closure.py.
 * Runtime reads only local manifests/archives; it never fetches history or executes a command.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const referenceKey = row => JSON.stringify([row.source, row.raw_target, row.kind, row.line]);
const RESOLUTIONS = new Set(['retired-target', 'retired-pattern', 'historical-document', 'external',
  'workspace-artifact', 'diagnostic-example', 'branch-label', 'documented-unavailable']);
export const ACTIONABLE = new Set(['missing', 'evidence-missing', 'historical-missing', 'ambiguous',
  'invalid', 'pattern-missing', 'identifier-unresolved', 'closure-stale']);

export function closeReferences(rows, docs, manifest, root, safeLocal) {
  if (manifest == null) return rows;
  if (!Array.isArray(manifest.records) || !Array.isArray(manifest.proofs)) throw new Error('Malformed reference closure manifest');
  if (manifest.schema_version !== '1.0') throw new Error('Unsupported reference closure schema');
  const proofTypes = {'retired-target':'git-delete', 'retired-pattern':'git-pattern', 'historical-document':'git-archive',
    external:'context', 'workspace-artifact':'context', 'diagnostic-example':'context', 'branch-label':'context', 'documented-unavailable':'unavailable'};
  const sources = new Map(docs.map(doc => [doc.path, doc]));
  const records = new Map(), proofs = new Map();
  for (const proof of manifest.proofs || []) {
    if (!proof.id || proofs.has(proof.id)) throw new Error('Duplicate or absent closure proof ID');
    proofs.set(proof.id, proof);
  }
  for (const record of manifest.records) {
    const key = referenceKey(record);
    if (records.has(key) || !/^[a-f0-9]{64}$/.test(record.source_sha256)) throw new Error('Invalid/duplicate reference closure');
    if (record.resolution && (!RESOLUTIONS.has(record.resolution) || !proofs.has(record.proof_id))) throw new Error('Unsupported/unproven reference closure');
    if (record.resolution && proofs.get(record.proof_id)?.type !== proofTypes[record.resolution]) throw new Error('Closure resolution does not match its proof type');
    records.set(key, record);
  }
  const archiveHashes = new Map();
  return rows.map(edge => {
    const record = records.get(referenceKey(edge));
    // Current existing targets win; a retirement receipt cannot hide a restored implementation.
    if (!record?.resolution || edge.resolved || edge.resolution === 'invalid') return edge;
    const source = sources.get(edge.source), proof = proofs.get(record.proof_id);
    const stale = reason => ({...edge, resolved: 0, resolution: 'closure-stale', closure_id: record.id, reason});
    if (source?.sha256 !== record.source_sha256 || source?.status !== record.source_status) return stale('Source changed since review; revalidate this occurrence');
    if (['retired-target','retired-pattern'].includes(record.resolution) && edge.target.replace(/\/$/, '') !== proof.path) return stale('Target normalization changed since review');
    const extra = {closure_id: record.id, closure_proof: proof.id, closure_status: 'reviewed', reason: record.reason};
    if (record.resolution === 'historical-document') {
      if (!proof.archive || !sources.has(proof.archive) || !safeLocal(root, proof.archive)) return stale('Recovered archive is absent or unsafe');
      if (!archiveHashes.has(proof.archive)) archiveHashes.set(proof.archive, digest(fs.readFileSync(path.join(root, proof.archive))));
      if (archiveHashes.get(proof.archive) !== proof.sha256) return stale('Recovered archive differs from its verified Git blob');
      return {...edge, ...extra, resolution: 'historical-document', resolved: 1, target: proof.archive,
        verification: 'exact_historical_blob', historical_source: {commit: proof.commit, path: proof.path, blob: proof.blob, sha256: proof.sha256},
        current_authority: false};
    }
    return {...edge, ...extra, resolution: record.resolution, resolved: 0,
      verification: proof.verification, repository: proof.repository || edge.repository || null,
      historical_source: proof.commit ? {commit: proof.commit, path: proof.path || edge.target} : undefined,
      evidence_available: record.resolution === 'documented-unavailable' ? false : undefined,
      current_authority: false};
  });
}

export function referenceSummary(rows) {
  const actionable = rows.filter(e => ACTIONABLE.has(e.resolution) || e.selector?.verification === 'out_of_range');
  return {
    open_local_gaps: actionable.length,
    local_gap_gate: actionable.length ? 'FAIL' : 'PASS',
    reviewed_closure_references: rows.filter(e => e.closure_status === 'reviewed').length,
    verified_historical_references: rows.filter(e => e.resolution === 'historical-document').length,
    documented_unavailable_references: rows.filter(e => ['documented-unavailable', 'historical-source-unavailable', 'source-not-imported'].includes(e.resolution)).length,
    retired_references: rows.filter(e => ['retired-target', 'retired-pattern'].includes(e.resolution)).length,
    external_unverified_references: rows.filter(e => e.resolution === 'external').length,
    contextual_nonfile_references: rows.filter(e => ['workspace-artifact', 'diagnostic-example', 'branch-label', 'command-example', 'local-artifact', 'template', 'unscoped-literal'].includes(e.resolution)).length,
  };
}
