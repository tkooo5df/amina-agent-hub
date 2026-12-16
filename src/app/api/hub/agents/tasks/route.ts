import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import {
  deleteAgentTask,
  getAgentAutomationSnapshot,
  runAgentTaskById,
  runDueAutomatedTasks,
  toggleAgentTask,
  upsertAgentTask,
  type HubAgentId,
  type ManagedPlatform,
  type ScheduleIntervalPreset
} from '@/lib/ai/agent-automation';

export const maxDuration = 120;

export async function GET() {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const snapshot = await getAgentAutomationSnapshot();
  return NextResponse.json({ ok: true, ...snapshot });
}

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    action?: 'upsert_task' | 'toggle_task' | 'run_task' | 'run_due';
    taskId?: string;
    id?: string;
    agentId?: HubAgentId;
    title?: string;
    description?: string;
    prompt?: string;
    workspaceId?: string;
    platforms?: ManagedPlatform[];
    enabled?: boolean;
    schedulePreset?: ScheduleIntervalPreset;
    customIntervalMinutes?: number;
    notifyTelegram?: boolean;
    locale?: 'ar' | 'fr' | 'en';
  } = {};

  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const action = body.action || 'upsert_task';

  if (action === 'toggle_task') {
    if (!body.taskId) {
      return NextResponse.json({ ok: false, error: 'taskId is required' }, { status: 400 });
    }
    const res = await toggleAgentTask(body.taskId, Boolean(body.enabled));
    const snapshot = await getAgentAutomationSnapshot();
    return NextResponse.json({ ...res, ...snapshot }, { status: res.ok ? 200 : 404 });
  }

  if (action === 'run_task') {
    if (!body.taskId) {
      return NextResponse.json({ ok: false, error: 'taskId is required' }, { status: 400 });
    }
    const res = await runAgentTaskById(body.taskId, {
      trigger: 'manual',
      locale: body.locale || 'ar',
      overrideWorkspaceId: body.workspaceId,
      overridePrompt: body.prompt
    });
    const snapshot = await getAgentAutomationSnapshot();
    return NextResponse.json({ ...res, ...snapshot }, { status: res.ok ? 200 : 400 });
  }

  if (action === 'run_due') {
    const res = await runDueAutomatedTasks({ trigger: 'api' });
    const snapshot = await getAgentAutomationSnapshot();
    return NextResponse.json({ ...res, ...snapshot });
  }

  if (!body.title?.trim() || !body.prompt?.trim()) {
    return NextResponse.json(
      { ok: false, error: 'title and prompt are required' },
      { status: 400 }
    );
  }

  const saved = await upsertAgentTask({
    id: body.id || body.taskId,
    agentId: body.agentId || 'social_page_manager',
    title: body.title.trim(),
    description: body.description?.trim(),
    prompt: body.prompt.trim(),
    workspaceId: body.workspaceId?.trim(),
    platforms: body.platforms,
    enabled: body.enabled,
    schedulePreset: body.schedulePreset || 'manual',
    customIntervalMinutes: body.customIntervalMinutes,
    notifyTelegram: body.notifyTelegram
  });

  const snapshot = await getAgentAutomationSnapshot();
  return NextResponse.json({ ...saved, ...snapshot });
}

export async function DELETE(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const taskId = url.searchParams.get('taskId')?.trim();
  if (!taskId) {
    return NextResponse.json({ ok: false, error: 'taskId query param required' }, { status: 400 });
  }

  await deleteAgentTask(taskId);
  const snapshot = await getAgentAutomationSnapshot();
  return NextResponse.json({ ok: true, ...snapshot });
}
