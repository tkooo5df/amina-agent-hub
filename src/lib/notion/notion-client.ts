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

export type NotionPropertyType =
  | 'title'
  | 'rich_text'
  | 'number'
  | 'select'
  | 'multi_select'
  | 'date'
  | 'checkbox'
  | 'url'
  | 'email'
  | 'phone_number';

export interface NotionPropertyDefInput {
  name: string;
  type: NotionPropertyType;
  options?: Array<{ name: string; color?: string }>;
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

function buildNotionPropertySchema(defs: NotionPropertyDefInput[]): Record<string, unknown> {
  const schema: Record<string, unknown> = {};
  let hasTitle = false;

  for (const def of defs) {
    const name = String(def.name || '').trim();
    if (!name) continue;
    if (def.type === 'title') {
      hasTitle = true;
      schema[name] = { title: {} };
    } else if (def.type === 'select') {
      schema[name] = {
        select: {
          options: (def.options || []).map((o) => ({
            name: String(o.name).trim(),
            ...(o.color ? { color: o.color } : {})
          }))
        }
      };
    } else if (def.type === 'multi_select') {
      schema[name] = {
        multi_select: {
          options: (def.options || []).map((o) => ({
            name: String(o.name).trim(),
            ...(o.color ? { color: o.color } : {})
          }))
        }
      };
    } else {
      schema[name] = { [def.type]: {} };
    }
  }

  if (!hasTitle) {
    schema['المهمة'] = { title: {} };
  }

  return schema;
}

function formatPropertyValueForNotion(propType: string, rawVal: unknown): unknown {
  if (rawVal === undefined || rawVal === null) return undefined;

  switch (propType) {
    case 'title':
      return { title: [{ type: 'text', text: { content: String(rawVal).slice(0, 2000) } }] };
    case 'rich_text':
      return { rich_text: [{ type: 'text', text: { content: String(rawVal).slice(0, 2000) } }] };
    case 'number': {
      const n = Number(rawVal);
      return Number.isFinite(n) ? { number: n } : undefined;
    }
    case 'checkbox':
      return { checkbox: rawVal === true || rawVal === 'true' || rawVal === 1 };
    case 'select': {
      const s = String(rawVal).trim();
      return s ? { select: { name: s } } : undefined;
    }
    case 'status': {
      const s = String(rawVal).trim();
      return s ? { status: { name: s } } : undefined;
    }
    case 'multi_select': {
      const arr = Array.isArray(rawVal)
        ? rawVal
        : String(rawVal)
            .split(/[,،]+/)
            .map((x) => x.trim())
            .filter(Boolean);
      return { multi_select: arr.map((name) => ({ name: String(name).trim() })) };
    }
    case 'date': {
      if (typeof rawVal === 'object' && rawVal !== null && 'start' in (rawVal as any)) {
        return { date: rawVal };
      }
      const s = String(rawVal).trim();
      return s ? { date: { start: s } } : undefined;
    }
    case 'url': {
      const s = String(rawVal).trim();
      return s ? { url: s } : undefined;
    }
    case 'email': {
      const s = String(rawVal).trim();
      return s ? { email: s } : undefined;
    }
    case 'phone_number': {
      const s = String(rawVal).trim();
      return s ? { phone_number: s } : undefined;
    }
    default:
      return undefined;
  }
}

function simplifyNotionProperties(props: Record<string, any>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(props || {})) {
    const t = prop?.type;
    if (!t) continue;
    if (t === 'title') out[key] = (prop.title || []).map((x: any) => x?.plain_text || '').join('');
    else if (t === 'rich_text') out[key] = (prop.rich_text || []).map((x: any) => x?.plain_text || '').join('');
    else if (t === 'number') out[key] = prop.number;
    else if (t === 'checkbox') out[key] = Boolean(prop.checkbox);
    else if (t === 'select') out[key] = prop.select?.name || null;
    else if (t === 'status') out[key] = prop.status?.name || null;
    else if (t === 'multi_select') out[key] = (prop.multi_select || []).map((x: any) => x?.name);
    else if (t === 'date') out[key] = prop.date?.start || null;
    else if (t === 'url') out[key] = prop.url || null;
    else if (t === 'email') out[key] = prop.email || null;
    else if (t === 'phone_number') out[key] = prop.phone_number || null;
  }
  return out;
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
    properties: simplifyNotionProperties(pageRes.data.properties || {}),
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

export async function notionCreateDatabase(params: {
  parentPageId: string;
  title: string;
  properties: NotionPropertyDefInput[];
  isInline?: boolean;
}) {
  const parentPageId = params.parentPageId.trim();
  if (!parentPageId) return { ok: false, error: 'parentPageId is required' };

  const schema = buildNotionPropertySchema(params.properties || []);
  const res = await notionRequest<any>('/databases', {
    method: 'POST',
    body: {
      parent: { type: 'page_id', page_id: parentPageId },
      title: [{ type: 'text', text: { content: params.title.trim() || 'جدول المهام' } }],
      is_inline: params.isInline ?? true,
      properties: schema
    }
  });
  if (!res.ok) return res;

  return {
    ok: true,
    databaseId: res.data.id,
    url: res.data.url,
    title: params.title,
    properties: Object.keys(res.data.properties || {})
  };
}

export async function notionGetDatabaseSchemaAndRows(params: {
  databaseId: string;
  pageSize?: number;
}) {
  const databaseId = params.databaseId.trim();
  if (!databaseId) return { ok: false, error: 'databaseId is required' };

  const [dbRes, queryRes] = await Promise.all([
    notionRequest<any>(`/databases/${encodeURIComponent(databaseId)}`),
    notionRequest<any>(`/databases/${encodeURIComponent(databaseId)}/query`, {
      method: 'POST',
      body: { page_size: Math.min(50, Math.max(1, params.pageSize ?? 25)) }
    })
  ]);

  if (!dbRes.ok) return dbRes;

  const schema: Record<string, { type: string; options?: string[] }> = {};
  for (const [name, def] of Object.entries((dbRes.data?.properties || {}) as Record<string, any>)) {
    const type = String(def?.type || '');
    const opts =
      type === 'select'
        ? (def.select?.options || []).map((o: any) => o.name)
        : type === 'multi_select'
        ? (def.multi_select?.options || []).map((o: any) => o.name)
        : type === 'status'
        ? (def.status?.options || []).map((o: any) => o.name)
        : undefined;
    schema[name] = { type, ...(opts ? { options: opts } : {}) };
  }

  const rows = (queryRes.data?.results || []).map((page: any) => ({
    rowId: page.id,
    url: page.url,
    properties: simplifyNotionProperties(page.properties || {})
  }));

  return {
    ok: true,
    databaseId: dbRes.data.id,
    title: extractTitle(dbRes.data),
    url: dbRes.data.url,
    schema,
    rowCount: rows.length,
    rows
  };
}

export async function notionUpdateDatabaseSchema(params: {
  databaseId: string;
  properties: NotionPropertyDefInput[];
}) {
  const databaseId = params.databaseId.trim();
  if (!databaseId) return { ok: false, error: 'databaseId is required' };

  const schema = buildNotionPropertySchema(params.properties || []);
  // Remove auto-added 'المهمة' if caller didn't include a title property when patching an existing DB
  if (!params.properties.some((p) => p.type === 'title')) {
    delete schema['المهمة'];
  }

  const res = await notionRequest<any>(`/databases/${encodeURIComponent(databaseId)}`, {
    method: 'PATCH',
    body: { properties: schema }
  });
  if (!res.ok) return res;

  return {
    ok: true,
    databaseId: res.data.id,
    properties: Object.keys(res.data.properties || {})
  };
}

export async function notionUpsertDatabaseRow(params: {
  databaseId?: string;
  rowPageId?: string;
  values: Record<string, unknown>;
  blocks?: NotionSimpleBlockInput[];
}) {
  let targetDbId = params.databaseId?.trim() || '';
  const rowPageId = params.rowPageId?.trim() || '';

  if (!targetDbId && !rowPageId) {
    return { ok: false, error: 'Provide databaseId (to create) or rowPageId (to update)' };
  }

  if (rowPageId && !targetDbId) {
    const pageInfo = await notionRequest<any>(`/pages/${encodeURIComponent(rowPageId)}`);
    if (!pageInfo.ok) return pageInfo;
    targetDbId = String(pageInfo.data?.parent?.database_id || '');
  }

  let dbProps: Record<string, any> = {};
  if (targetDbId) {
    const dbRes = await notionRequest<any>(`/databases/${encodeURIComponent(targetDbId)}`);
    if (!dbRes.ok) return dbRes;
    dbProps = dbRes.data?.properties || {};
  }

  const notionProps: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(params.values || {})) {
    const propDef = dbProps[key];
    if (!propDef) continue;
    const formatted = formatPropertyValueForNotion(propDef.type, val);
    if (formatted !== undefined) {
      notionProps[key] = formatted;
    }
  }

  if (rowPageId) {
    const res = await notionRequest<any>(`/pages/${encodeURIComponent(rowPageId)}`, {
      method: 'PATCH',
      body: { properties: notionProps }
    });
    if (!res.ok) return res;
    return {
      ok: true,
      rowId: res.data.id,
      url: res.data.url,
      updatedFields: Object.keys(notionProps)
    };
  }

  const body: Record<string, unknown> = {
    parent: { database_id: targetDbId },
    properties: notionProps
  };
  if (Array.isArray(params.blocks) && params.blocks.length > 0) {
    body.children = params.blocks.slice(0, 50).map(toNotionBlock);
  }

  const res = await notionRequest<any>('/pages', { method: 'POST', body });
  if (!res.ok) return res;

  return {
    ok: true,
    rowId: res.data.id,
    url: res.data.url,
    filledFields: Object.keys(notionProps)
  };
}
