import 'server-only';

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

export type NotionBlockType =
  | 'paragraph'
  | 'heading_1'
  | 'heading_2'
  | 'heading_3'
  | 'bulleted_list_item'
  | 'numbered_list_item'
  | 'to_do';

export interface NotionSimpleBlockInput {
  type?: NotionBlockType;
  text: string;
  checked?: boolean;
}

function getNotionApiKey(): string {
  return (process.env.NOTION_API_KEY || '').trim();
}

export function isNotionConfigured(): boolean {
  return Boolean(getNotionApiKey());
}

async function notionRequest<T = any>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {}
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  const apiKey = getNotionApiKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: 'NOTION_API_KEY is not configured in AMINA_AGENT_HUB environment.'
    };
  }

  try {
    const res = await fetch(`${NOTION_API_BASE}${path}`, {
      method: options.method || 'GET',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Notion-Version': NOTION_VERSION,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: String((json as any)?.message || `Notion HTTP ${res.status}`)
      };
    }
    return { ok: true, status: res.status, data: json as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

function extractTitle(item: any): string {
  if (!item) return 'Untitled';
  if (Array.isArray(item.title)) {
    return item.title.map((t: any) => t?.plain_text || '').join('').trim() || 'Untitled';
  }
  const props = item.properties || {};
  for (const key of Object.keys(props)) {
    const p = props[key];
    if (p?.type === 'title' && Array.isArray(p.title)) {
      const txt = p.title.map((t: any) => t?.plain_text || '').join('').trim();
      if (txt) return txt;
    }
  }
  return 'Untitled';
}

function toNotionBlock(input: NotionSimpleBlockInput) {
  const type: NotionBlockType = input.type || 'paragraph';
  const richText = [{ type: 'text', text: { content: String(input.text || '').slice(0, 2000) } }];
  if (type === 'to_do') {
    return {
      object: 'block',
      type: 'to_do',
      to_do: { rich_text: richText, checked: Boolean(input.checked) }
    };
  }
  return {
    object: 'block',
    type,
    [type]: { rich_text: richText }
  };
}

function extractBlockText(block: any): string {
  const t = block?.type;
  if (!t || !block[t]) return '';
  const rich = block[t]?.rich_text;
  if (!Array.isArray(rich)) return '';
  return rich.map((r: any) => r?.plain_text || '').join('');
}

export async function notionSearch(params: {
  query?: string;
  filterType?: 'page' | 'database';
  pageSize?: number;
}) {
  const body: Record<string, unknown> = {
    page_size: Math.min(25, Math.max(1, params.pageSize ?? 15))
  };
  if (params.query?.trim()) body.query = params.query.trim();
  if (params.filterType) {
    body.filter = { value: params.filterType, property: 'object' };
  }

  const res = await notionRequest<any>('/search', { method: 'POST', body });
  if (!res.ok) return res;

  const items = (res.data?.results || []).map((item: any) => ({
    id: item.id,
    object: item.object,
    title: extractTitle(item),
    url: item.url,
    lastEditedTime: item.last_edited_time
  }));

  return {
    ok: true,
    count: items.length,
    items
  };
}

export async function notionReadPage(params: { pageId: string }) {
  const pageId = params.pageId.trim();
  if (!pageId) return { ok: false, error: 'pageId is required' };

  const [pageRes, blocksRes] = await Promise.all([
    notionRequest<any>(`/pages/${encodeURIComponent(pageId)}`),
    notionRequest<any>(`/blocks/${encodeURIComponent(pageId)}/children?page_size=100`)
  ]);

  if (!pageRes.ok) return pageRes;

  const blocks = (blocksRes.data?.results || []).map((b: any) => ({
    id: b.id,
    type: b.type,
    text: extractBlockText(b),
    ...(b.type === 'to_do' ? { checked: Boolean(b.to_do?.checked) } : {})
  }));

  return {
    ok: true,
    id: pageRes.data.id,
    title: extractTitle(pageRes.data),
    url: pageRes.data.url,
    lastEditedTime: pageRes.data.last_edited_time,
    blocks
  };
}

export async function notionCreatePage(params: {
  parentId: string;
  parentType?: 'page_id' | 'database_id';
  title: string;
  blocks?: NotionSimpleBlockInput[];
}) {
  const parentId = params.parentId.trim();
  if (!parentId) return { ok: false, error: 'parentId is required' };

  const parentType = params.parentType || 'page_id';
  const body: Record<string, unknown> = {
    parent: parentType === 'database_id' ? { database_id: parentId } : { page_id: parentId },
    properties: {
      title: {
        title: [{ type: 'text', text: { content: params.title.trim() || 'صفحة جديدة' } }]
      }
    }
  };

  if (Array.isArray(params.blocks) && params.blocks.length > 0) {
    body.children = params.blocks.slice(0, 50).map(toNotionBlock);
  }

  const res = await notionRequest<any>('/pages', { method: 'POST', body });
  if (!res.ok) return res;

  return {
    ok: true,
    id: res.data.id,
    url: res.data.url,
    title: params.title
  };
}

export async function notionAppendBlocks(params: {
  pageId: string;
  blocks: NotionSimpleBlockInput[];
}) {
  const pageId = params.pageId.trim();
  if (!pageId) return { ok: false, error: 'pageId is required' };
  if (!Array.isArray(params.blocks) || params.blocks.length === 0) {
    return { ok: false, error: 'blocks array is required' };
  }

  const res = await notionRequest<any>(`/blocks/${encodeURIComponent(pageId)}/children`, {
    method: 'PATCH',
    body: {
      children: params.blocks.slice(0, 50).map(toNotionBlock)
    }
  });
  if (!res.ok) return res;

  return {
    ok: true,
    appendedCount: Array.isArray(res.data?.results) ? res.data.results.length : params.blocks.length
  };
}

export async function notionUpdateBlockOrTitle(params: {
  blockId?: string;
  blockType?: NotionBlockType;
  text?: string;
  checked?: boolean;
  pageId?: string;
  newTitle?: string;
}) {
  if (params.pageId && params.newTitle) {
    const res = await notionRequest<any>(`/pages/${encodeURIComponent(params.pageId.trim())}`, {
      method: 'PATCH',
      body: {
        properties: {
          title: {
            title: [{ type: 'text', text: { content: params.newTitle.trim() } }]
          }
        }
      }
    });
    if (!res.ok) return res;
    return { ok: true, updatedPageId: res.data.id, title: params.newTitle };
  }

  if (params.blockId && params.text !== undefined) {
    const type: NotionBlockType = params.blockType || 'paragraph';
    const richText = [{ type: 'text', text: { content: params.text.slice(0, 2000) } }];
    const body =
      type === 'to_do'
        ? { to_do: { rich_text: richText, ...(params.checked !== undefined ? { checked: params.checked } : {}) } }
        : { [type]: { rich_text: richText } };

    const res = await notionRequest<any>(`/blocks/${encodeURIComponent(params.blockId.trim())}`, {
      method: 'PATCH',
      body
    });
    if (!res.ok) return res;
    return { ok: true, updatedBlockId: res.data.id };
  }

  return { ok: false, error: 'Provide either (pageId + newTitle) or (blockId + text)' };
}
