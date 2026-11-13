import type { Workbench } from './workbench.js';
import { z } from 'zod';
import { memoryResource } from './memory-resources.js';

export async function memoryRoute(w: Workbench, route: string, read: boolean, input: unknown) {
  if (!route.startsWith('memory/') && route !== 'platforms') return;
  if (read && route === 'platforms') return { platforms: [
    { id: 'workbench', name: '智能测试工作台', base: w.cloud.base || 'http://10.43.104.178:32083', connected: Boolean(w.cloud.base),
      username: w.s.account!.username, capabilities: ['云端项目', '云端 Agent', 'HikBot'] },
    { id: 'memory', name: '记忆中心', ...await w.memory.status(), capabilities: ['知识库', 'MCP', '技能', '文件服务'] },
  ] };
  if (read && route === 'memory/status') return w.memory.status();
  if (read && route === 'memory/catalog') return w.memory.catalog();
  if (!read && route === 'memory/resource') return memoryResource(w.memory, input);
  if (!read && route === 'memory/connect') { const options = z.object({ force: z.boolean().default(false) }).strict().parse(input); await w.memory.connect(options.force); return w.memory.status(); }
  if (!read && route === 'memory/install') {
    const { requestId, ...selection } = z.object({ requestId: z.string().uuid(), projectIds: z.array(z.string()), skillIds: z.array(z.string()), mcpIds: z.array(z.string()) }).strict().parse(input);
    return w.memory.enqueue(selection, requestId);
  }
  throw Error('记忆中心操作不存在');
}
