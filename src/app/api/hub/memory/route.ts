import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import {
  deleteMemory,
  searchMemories,
  upsertMemory,
  type MemoryCategory
} from '@/lib/ai/agent-memory';

export const dynamic = 'force-dynamic';

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'project',
  'preference',
  'contact',
  'strategy',
  'workflow',
  'fact',
  'rule'
]);

export async function GET(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const query = url.searchParams.get('q') || undefined;
  const rawCat = url.searchParams.get('category') as MemoryCategory | null;
  const category = rawCat && VALID_CATEGORIES.has(rawCat) ? rawCat : undefined;
  const workspaceId = url.searchParams.get('workspaceId') || undefined;

  const memories = await searchMemories({ query, category, workspaceId, limit: 100 });
  return NextResponse.json({ ok: true, count: memories.length, memories });
}

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    id?: string;
    key?: string;
    title?: string;
    content?: string;
    category?: MemoryCategory;
    workspaceId?: string;
    tags?: string[];
    importance?: 'high' | 'normal';
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const title = (body.title || '').trim();
  const content = (body.content || '').trim();
  if (!title || !content) {
    return NextResponse.json({ ok: false, error: 'Title and content are required' }, { status: 400 });
  }

  const category: MemoryCategory =
    body.category && VALID_CATEGORIES.has(body.category) ? body.category : 'fact';

  const memory = await upsertMemory({
    id: body.id,
    key: body.key,
    title,
    content,
    category,
    workspaceId: body.workspaceId,
    tags: Array.isArray(body.tags) ? body.tags : [],
    importance: body.importance === 'high' ? 'high' : 'normal',
    source: 'web'
  });

  const memories = await searchMemories({ limit: 100 });
  return NextResponse.json({ ok: true, memory, memories });
}

export async function DELETE(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  let idOrKey = (url.searchParams.get('id') || url.searchParams.get('key') || '').trim();
  if (!idOrKey) {
    try {
      const body = (await req.json()) as { id?: string; idOrKey?: string };
      idOrKey = (body.idOrKey || body.id || '').trim();
    } catch {
      // ignore
    }
  }

  if (!idOrKey) {
    return NextResponse.json({ ok: false, error: 'Memory id or key required' }, { status: 400 });
  }

  const res = await deleteMemory(idOrKey);
  const memories = await searchMemories({ limit: 100 });
  return NextResponse.json({ ok: true, deleted: res.deleted, memories });
}
