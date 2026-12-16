import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { runDueAutomatedTasks } from '@/lib/ai/agent-automation';

export const maxDuration = 120;

async function authorizeCronOrAdmin(req: Request): Promise<boolean> {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get('authorization')?.trim() || '';
  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return true;
  }

  // Fallback for logged-in Hub sessions triggering via dashboard/manual check
  try {
    await requireHubAuth();
    return true;
  } catch {
    return false;
  }
}

export async function GET(req: Request) {
  if (!(await authorizeCronOrAdmin(req))) {
    return NextResponse.json({ ok: false, error: 'Unauthorized cron trigger' }, { status: 401 });
  }

  const result = await runDueAutomatedTasks({ trigger: 'cron' });
  return NextResponse.json(result);
}

export async function POST(req: Request) {
  return GET(req);
}
