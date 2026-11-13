import { z } from 'zod';
import type { MemoryCenter } from './memory-center.js';

const id = z.string().min(1).max(512);
export const resourceQuery = z.discriminatedUnion('action', [
  z.object({ action: z.literal('knowledge/catalog') }).strict(),
  z.object({ action: z.literal('knowledge/tree'), wikiId: id }).strict(),
  z.object({ action: z.literal('knowledge/pages'), wikiId: id, offset: z.number().int().min(0).max(1000000).default(0) }).strict(),
  z.object({ action: z.literal('knowledge/read'), wikiId: id, path: id }).strict(),
  z.object({ action: z.literal('knowledge/search'), wikiId: id, query: z.string().min(1).max(1000) }).strict(),
  z.object({ action: z.literal('skills/content'), id }).strict(),
  z.object({ action: z.literal('mcp/services') }).strict(),
  z.object({ action: z.literal('files/list'), offset: z.number().int().min(0).max(1000000).default(0), query: z.string().max(180).default('') }).strict(),
]);

/** Explicit read operations only; callers cannot choose an upstream URL or headers. */
export async function memoryResource(center: MemoryCenter, input: unknown) {
  const q = resourceQuery.parse(input);
  switch (q.action) {
    case 'knowledge/catalog': return center.panel('/knowledge/git-wiki/catalog', {});
    case 'knowledge/tree': {
      const page = z.object({ path: z.string().min(1).max(2048), title: z.string(), description: z.string().optional() }).passthrough();
      const batch = z.object({ items: z.array(page).max(5000), total: z.number().int().min(0).max(100000) });
      const items: z.infer<typeof page>[] = [], seen = new Set<string>();
      let total = 0;
      do {
        const next = batch.parse(await center.panel('/knowledge/git-wiki/list', { wiki_id: q.wikiId, offset: items.length, limit: 5000 }));
        total = next.total;
        if (!next.items.length && items.length < total) throw Error('知识目录分页中断，请刷新重试');
        for (const item of next.items) {
          if (seen.has(item.path)) throw Error('知识目录发生变化，请刷新重试');
          seen.add(item.path); items.push(item);
        }
      } while (items.length < total);
      return { items, total };
    }
    case 'knowledge/pages': return center.panel('/knowledge/git-wiki/list', { wiki_id: q.wikiId, offset: q.offset, limit: 200 });
    case 'knowledge/read': return center.panel('/knowledge/git-wiki/read', { wiki_id: q.wikiId, path: q.path });
    case 'knowledge/search': return center.panel('/knowledge/git-wiki/search', { wiki_id: q.wikiId, query: q.query });
    case 'skills/content': return center.panel('/skillhub/skills/' + encodeURIComponent(q.id) + '/content');
    case 'mcp/services': {
      const data = await center.panel('/mcp/services');
      // Platform client examples may carry credentials. The plugin only needs public resource metadata.
      return { items: z.array(z.object({ id, name: z.string(), description: z.string(), category: z.string(), status: z.string(),
        transport: z.string(), entrypoint: z.string(), status_message: z.string().optional(), tags: z.array(z.string()),
        tools: z.array(z.object({ name: z.string(), description: z.string(), inputSchema: z.record(z.string(), z.unknown()) })) })).max(1000).parse(data.items) };
    }
    case 'files/list': {
      const data = await center.panel('/files?' + new URLSearchParams({ offset: String(q.offset), q: q.query }));
      // Do not expose SSH usernames, internal node paths, deployment jobs or credentials from the admin payload.
      const files = z.array(z.object({ id, name: z.string(), size: z.number(), state: z.string(), created_at: z.string(),
        file_type: z.string(), owner_name: z.string().optional(), sha256: z.string() })).max(1000).parse(data.files);
      const nodes = z.array(z.object({ id, name: z.string(), role: z.string(), state: z.string() })).max(1000).parse(data.nodes ?? []);
      const page = z.object({ offset: z.number().int().min(0), total: z.number().int().min(0), has_more: z.boolean() })
        .parse(data.file_page ?? { offset: q.offset, total: files.length, has_more: false });
      return { files, nodes, page };
    }
  }
}
