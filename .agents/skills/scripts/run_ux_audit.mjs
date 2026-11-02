#!/usr/bin/env node
/**
 * UX Audit Runner — Node/Playwright version (fallback when Python playwright unavailable)
 * Usage: node run_ux_audit.mjs --url http://localhost:3002 --case-file path/to/cases.md --case-ids A1,A2
 */

import { chromium } from 'playwright';
import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs() {
  const args = process.argv.slice(2);
  const get = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : null;
  };
  return {
    url: get('--url') || 'http://localhost:3002',
    caseFile: get('--case-file'),
    caseIds: (get('--case-ids') || '').split(',').map((s) => s.trim()).filter(Boolean),
    outputDir: get('--output-dir') || `./ux-audit-${Date.now()}`,
    headless: !args.includes('--no-headless'),
  };
}

function parseCaseFile(path, idsFilter) {
  const text = readFileSync(path, 'utf-8');
  const cases = [];
  const re = /### 用例 ([A-Z][0-9]+)[：:]\s*([^\n]+)/g;
  let m;
  const matches = [...text.matchAll(re)];

  for (let i = 0; i < matches.length; i++) {
    const caseId = matches[i][1];
    const title = matches[i][2];
    if (idsFilter.length && !idsFilter.includes(caseId)) continue;

    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const section = text.slice(start, end).trim();

    const steps = [];
    for (const line of section.split('\n')) {
      const num = line.match(/^(\d+)[.\)]\s+(.+)/);
      if (num) steps.push({ id: `S${num[1]}`, description: num[2].trim() });
    }
    cases.push({ id: caseId, title, steps });
  }
  return cases;
}

async function runCase(page, case_, baseUrl, outputDir) {
  const results = [];
  await page.goto(baseUrl);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

  for (const step of case_.steps) {
    const t0 = Date.now();
    try {
      const desc = step.description;
      if (desc.includes('登录') || desc.includes('PIN')) {
        const pinInput = page.locator('input[type="password"], input[inputmode="numeric"]').first();
        await pinInput.fill('0000');
        await page.getByRole('button', { name: /登录|login/i }).first().click();
        await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      } else if (desc.includes('任务') || desc.includes('mission')) {
        await page.getByText(/任务|mission/i).first().click();
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      } else if (desc.includes('开始录制')) {
        const nameInput = page.locator('input[placeholder*="名称"], input[placeholder*="name"]').first();
        if (await nameInput.count()) await nameInput.fill('配电房-晨检');
        await page.getByRole('button', { name: /开始录制/i }).first().click();
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      } else if (desc.includes('标记点位')) {
        const count = desc.match(/(\d+)\s*次/)?.[1] || 1;
        for (let i = 0; i < parseInt(count, 10); i++) {
          await page.getByRole('button', { name: /标记点位/i }).first().click({ timeout: 5000 });
          await page.waitForTimeout(400);
        }
      } else if (desc.includes('停止')) {
        await page.getByRole('button', { name: /停止/i }).first().click({ timeout: 5000 });
        await page.waitForTimeout(600);
      } else if (desc.includes('编辑路线')) {
        await page.getByRole('button', { name: /编辑路线/i }).first().click({ timeout: 5000 });
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      } else if (desc.includes('暂停')) {
        await page.getByRole('button', { name: /暂停/i }).first().click({ timeout: 5000 });
      } else if (desc.includes('恢复')) {
        await page.getByRole('button', { name: /恢复/i }).first().click({ timeout: 5000 });
      } else if (desc.includes('Path tolerance') || desc.includes('WIDE') || desc.includes('STRICT')) {
        const sel = page.locator('select').first();
        if (await sel.count()) await sel.selectOption('STRICT');
        await page.waitForTimeout(300);
        if (await sel.count()) await sel.selectOption('WIDE');
      } else if (desc.includes('动作下拉') || desc.includes('拍照')) {
        await page.getByRole('button', { name: /拍照|动作/i }).first().click({ timeout: 5000 });
      } else if (desc.includes('测温') || desc.includes('充电站')) {
        await page.getByText(desc.includes('测温') ? '测温' : '充电站').first().click({ timeout: 3000 });
      } else if (desc.includes('创建任务计划')) {
        await page.getByRole('button', { name: /创建任务计划/i }).first().click({ timeout: 5000 });
      } else if (desc.includes('返回操控')) {
        await page.getByRole('button', { name: /返回操控/i }).first().click({ timeout: 5000 });
      }

      await page.waitForTimeout(400);
      const shotPath = join(outputDir, 'screenshots', `${case_.id}_${step.id}_after.png`);
      mkdirSync(dirname(shotPath), { recursive: true });
      await page.screenshot({ path: shotPath, fullPage: false });

      results.push({
        step_id: step.id,
        description: step.description,
        status: 'pass',
        duration_ms: Date.now() - t0,
        screenshot: shotPath,
      });
    } catch (e) {
      try {
        const shotPath = join(outputDir, 'screenshots', `${case_.id}_${step.id}_error.png`);
        mkdirSync(dirname(shotPath), { recursive: true });
        await page.screenshot({ path: shotPath, fullPage: false });
      } catch (_) {}
      results.push({
        step_id: step.id,
        description: step.description,
        status: 'fail',
        error: String(e.message || e),
        duration_ms: Date.now() - t0,
      });
    }
  }

  const passed = results.filter((r) => r.status === 'pass').length;
  const total = results.length;
  const completionRate = total ? Math.round((passed / total) * 100) : 0;
  const overallScore = Math.min(100, completionRate * 0.5 + (total <= 5 ? 50 : total <= 8 ? 40 : 30));

  return {
    case_id: case_.id,
    title: case_.title,
    passed: passed === total,
    steps: results,
    completion_rate: completionRate,
    overall_score: Math.round(overallScore),
    total_steps: total,
  };
}

function buildReport(results, outputDir, baseUrl) {
  let md = `# UX 体验审计报告\n\n> 目标应用：${baseUrl}\n> 生成时间：${new Date().toISOString()}\n\n---\n\n`;
  for (const r of results) {
    md += `## ${r.case_id}：${r.title}\n\n`;
    md += `**状态：** ${r.passed ? '✅ 全部通过' : '❌ 有步骤失败'}\n`;
    md += `**完成率：** ${r.completion_rate}%\n**综合评分：** ${r.overall_score}/100\n\n### 步骤详情\n\n`;
    for (const s of r.steps) {
      md += `#### ${s.step_id}｜${s.description}\n`;
      md += `- **状态：** ${s.status === 'pass' ? '✅' : '❌'} ${s.status}\n`;
      if (s.screenshot) md += `- **截图：** ![](${s.screenshot})\n`;
      if (s.error) md += `- **错误：** \`${s.error}\`\n`;
      md += '\n';
    }
    md += '\n';
  }
  return md;
}

async function main() {
  const opts = parseArgs();
  if (!opts.caseFile) {
    console.error('Usage: node run_ux_audit.mjs --url URL --case-file PATH [--case-ids A1,A2]');
    process.exit(1);
  }

  const cases = parseCaseFile(opts.caseFile, opts.caseIds);
  if (!cases.length) {
    console.error('No cases found. Check --case-file and --case-ids.');
    process.exit(1);
  }

  mkdirSync(opts.outputDir, { recursive: true });
  mkdirSync(join(opts.outputDir, 'screenshots'), { recursive: true });

  console.log(`📋 Found ${cases.length} case(s). Output: ${opts.outputDir}`);

  const browser = await chromium.launch({ headless: opts.headless });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();

  const results = [];
  for (const c of cases) {
    console.log(`▶ Running: ${c.id} — ${c.title}`);
    const r = await runCase(page, c, opts.url, opts.outputDir);
    results.push(r);
    console.log(`   ${r.passed ? '✅ PASS' : '❌ FAIL'} | Score: ${r.overall_score}/100 | ${r.total_steps} steps`);
  }

  await browser.close();

  const report = buildReport(results, opts.outputDir, opts.url);
  const reportPath = join(opts.outputDir, 'ux-audit-report.md');
  writeFileSync(reportPath, report, 'utf-8');

  const dataPath = join(opts.outputDir, 'ux-audit-data.json');
  writeFileSync(dataPath, JSON.stringify(results, null, 2), 'utf-8');

  console.log(`\n✅ Report: ${reportPath}`);
  console.log(`📁 Screenshots: ${join(opts.outputDir, 'screenshots')}`);
  process.exit(results.every((r) => r.passed) ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
