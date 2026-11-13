import test from 'node:test';
import assert from 'node:assert/strict';
import { knowledgeTree, knowledgeLink } from '../web/memory-knowledge.js';
import { memoryResource } from '../src/memory-resources.js';
import type { MemoryCenter } from '../src/memory-center.js';

test('knowledge tree retains all levels, folder landing pages and documents beyond the first page', () => {
  const pages = [{ path: 'MCS/business', title: '业务目录' }, { path: 'MCS/business/overview', title: '业务导航' },
    ...Array.from({ length: 6500 }, (_,i) => ({ path: 'MCS/module-' + i + '/guide', title: '指南 ' + i }))];
  const tree = knowledgeTree(pages);
  assert.equal(tree.length,1); assert.equal(tree[0].children.length,6501);
  const folder = tree[0].children.find(n => n.name === 'business')!;
  assert.equal(folder.page?.title,'业务目录'); assert.equal(folder.children[0].page?.title,'业务导航');
  assert.equal(tree[0].children.find(n => n.name === 'module-6499')?.children[0].page?.title,'指南 6499');
});
test('knowledge references resolve encoded relative and root paths, rejecting external protocols and traversal', () => {
  const pages = [{path:'MCS/business/overview',title:'导航'},{path:'MCS/intro',title:'介绍'},{path:'MCS/business/信号匹配',title:'信号匹配'}];
  assert.equal(knowledgeLink(pages[0].path,'../intro.md',pages),'MCS/intro');
  assert.equal(knowledgeLink(pages[0].path,'/MCS/intro.md#介绍',pages),'MCS/intro');
  assert.equal(knowledgeLink(pages[0].path,'./%E4%BF%A1%E5%8F%B7%E5%8C%B9%E9%85%8D.md',pages),'MCS/business/信号匹配');
  for (const href of ['../../../MCS/intro','javascript:alert(1)','//attacker.test','%00intro','%ZZ','missing.md']) assert.equal(knowledgeLink(pages[0].path,href,pages),undefined);
});
test('complete knowledge index follows all platform pages and refuses duplicate or stalled pagination', async () => {
  const pages = Array.from({length:6500}, (_,i) => ({ path:'wiki/page-'+i, title:'Page '+i }));
  const offsets: number[] = [];
  const center = { panel: async (_path: string, body: any) => { offsets.push(body.offset); return {items:pages.slice(body.offset,body.offset+5000),total:pages.length}; } } as unknown as MemoryCenter;
  const result = await memoryResource(center,{action:'knowledge/tree',wikiId:'wiki'});
  assert.equal(result.items.length,6500); assert.deepEqual(offsets,[0,5000]);
  center.panel = async () => ({items:[],total:6500});
  await assert.rejects(memoryResource(center,{action:'knowledge/tree',wikiId:'wiki'}),/分页中断/);
  center.panel = async () => ({items:[pages[0]],total:2});
  await assert.rejects(memoryResource(center,{action:'knowledge/tree',wikiId:'wiki'}),/发生变化/);
});
