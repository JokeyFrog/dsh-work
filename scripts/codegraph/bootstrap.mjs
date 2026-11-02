#!/usr/bin/env node
/** Rebuild both project graphs; never modifies global agent configuration. */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, exportGraph, audit } from './knowledge.mjs';

const toolchain = JSON.parse(fs.readFileSync(path.join(ROOT, 'codegraph/toolchain.json'), 'utf8'));
const env = { ...process.env, CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1', NO_COLOR: '1' };
function cli(args, capture = false) {
  const result = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['--yes', `${toolchain.npm_package}@${toolchain.npm_version}`, ...args],
    { cwd: ROOT, env, encoding: 'utf8', shell: process.platform === 'win32', stdio: capture ? 'pipe' : 'inherit' });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || `CodeGraph ${args[0]} failed: ${result.stderr || result.status}`);
  return result.stdout?.trim();
}
try {
  const installed = cli(['--version'], true);
  if (installed !== toolchain.npm_version) throw new Error(`Expected ${toolchain.npm_version}; got ${installed}`);
  const errors = path.join(ROOT, '.codegraph/errors.log');
  fs.rmSync(errors, { force: true });
  if (fs.existsSync(path.join(ROOT, '.codegraph/codegraph.db'))) cli(['index', '--quiet', ROOT]);
  else cli(['init', '--yes', ROOT]);
  if (fs.existsSync(errors) && fs.readFileSync(errors, 'utf8').trim()) throw new Error('Index errors: inspect .codegraph/errors.log');
  const status = JSON.parse(cli(['status', '--json', ROOT], true));
  status.projectPath = '.';
  status.indexPath = '.codegraph';
  const probe = JSON.parse(cli(['query', 'matchingPolicy', '--json', '--path', ROOT], true));
  if (!JSON.stringify(probe).includes('src/workbench.ts')) throw new Error('Expected matchingPolicy source absent');
  const knowledge = exportGraph();
  const health = audit();
  if (health.local_gap_gate !== 'PASS') throw new Error('Document reference gaps: run node scripts/codegraph/knowledge.mjs audit --strict-all');
  const report = { upstream_version: installed, code_status: status, document_status: knowledge, symbol_probe: 'matchingPolicy in src/workbench.ts', local_gap_gate: health.local_gap_gate };
  const folder = path.join(ROOT, '.runtime/codegraph');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'initialization.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
