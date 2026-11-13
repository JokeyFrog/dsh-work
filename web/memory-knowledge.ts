export interface KnowledgePage { path: string; title: string; description?: string }
export interface KnowledgeNode { name: string; path: string; page?: KnowledgePage; children: KnowledgeNode[] }
export const pageId = (path: string) => path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.md$/i, '');
export function knowledgeTree(pages: KnowledgePage[]): KnowledgeNode[] {
  const roots: KnowledgeNode[] = [], nodes = new Map<string, KnowledgeNode>();
  for (const page of pages) {
    let children = roots, path = '';
    const parts = pageId(page.path).split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      path = path ? path + '/' + parts[i] : parts[i];
      let node = nodes.get(path);
      if (!node) { node = { name: parts[i], path, children: [] }; nodes.set(path,node); children.push(node); }
      if (i === parts.length-1) node.page = page;
      children = node.children;
    }
  }
  const sort = (nodes: KnowledgeNode[]) => { nodes.sort((a,b) => Number(!a.children.length)-Number(!b.children.length) || a.name.localeCompare(b.name,'zh')); nodes.forEach(n => sort(n.children)); };
  sort(roots); return roots;
}
export function knowledgeLink(current: string, href: string, pages: KnowledgePage[]): string | undefined {
  if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(href)) return;
  let ref: string;
  try { ref = decodeURIComponent(href.split('#')[0].split('?')[0]); } catch { return; }
  if (!ref) return current;
  if (/[\x00-\x1f\x7f\\]/.test(ref)) return;
  const base = pageId(current).split('/').slice(0,-1), line = pageId(current).split('/')[0];
  const bases = ref.startsWith('/') ? [[]] : /^\.{1,2}\//.test(ref) ? [base] : [base,[line],[]];
  const known = new Map(pages.map(p => [pageId(p.path),p.path]));
  for (const prefix of bases) {
    const parts = [...prefix]; let valid = true;
    for (const part of ref.split('/')) {
      if (part === '..') { if (!parts.length) { valid = false; break; } parts.pop(); }
      else if (part && part !== '.') parts.push(part);
    }
    if (!valid) continue;
    const path = pageId(parts.join('/'));
    for (const candidate of [path,path+'/index',path+'/README']) if (known.has(candidate)) return known.get(candidate);
  }
}
