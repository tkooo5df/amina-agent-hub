import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { ADMIN_VOICE_INSTRUCTIONS } from '@/lib/ai/admin-voice';
import { PUBLISHER_AGENT_INSTRUCTIONS } from '@/lib/ai/publisher-agent';
import {
  deleteSkillDoc,
  hydrateProjectKnowledge,
  saveCustomGlobalInstructions,
  setProjectAgentMembership,
  upsertProjectProfile,
  upsertSkillDoc,
  type ProjectAgentId,
  type ProjectAgentSetting
} from '@/lib/ai/project-knowledge';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const store = await hydrateProjectKnowledge();
  return NextResponse.json({
    ok: true,
    coreInstructions: ADMIN_VOICE_INSTRUCTIONS,
    publisherBotInstructions: PUBLISHER_AGENT_INSTRUCTIONS,
    customGlobalInstructions: store.customGlobalInstructions,
    projectProfiles: Object.values(store.projects),
    skills: store.skills
  });
}

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    action?:
      | 'save_global_instructions'
      | 'save_project_profile'
      | 'toggle_project_agent'
      | 'save_skill'
      | 'toggle_skill';
    customGlobalInstructions?: string;
    workspaceId?: string;
    agentId?: ProjectAgentId;
    notes?: string;
    name?: string;
    description?: string;
    domainUrl?: string;
    audience?: string;
    tone?: string;
    contacts?: string;
    productsOrServices?: string;
    publishingRules?: string;
    memorySummary?: string;
    customInstructions?: string;
    enabledAgents?: ProjectAgentId[];
    agentSettings?: Partial<Record<ProjectAgentId, ProjectAgentSetting>>;
    skillId?: string;
    slug?: string;
    scope?: 'global' | 'project';
    enabled?: boolean;
    content?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  if (body.action === 'save_global_instructions') {
    const saved = await saveCustomGlobalInstructions(body.customGlobalInstructions || '');
    const store = await hydrateProjectKnowledge();
    return NextResponse.json({
      ok: true,
      customGlobalInstructions: saved,
      projectProfiles: Object.values(store.projects),
      skills: store.skills
    });
  }

  if (body.action === 'toggle_project_agent') {
    const wsId = (body.workspaceId || '').trim();
    const agentId = body.agentId;
    if (!wsId || !agentId) {
      return NextResponse.json(
        { ok: false, error: 'workspaceId and agentId are required' },
        { status: 400 }
      );
    }
    const project = await setProjectAgentMembership({
      workspaceId: wsId,
      agentId,
      enabled: Boolean(body.enabled),
      notes: body.notes
    });
    const store = await hydrateProjectKnowledge();
    return NextResponse.json({
      ok: true,
      project,
      projectProfiles: Object.values(store.projects)
    });
  }

  if (body.action === 'save_project_profile') {
    const wsId = (body.workspaceId || '').trim();
    if (!wsId) {
      return NextResponse.json({ ok: false, error: 'workspaceId is required' }, { status: 400 });
    }
    const project = await upsertProjectProfile({
      workspaceId: wsId,
      name: body.name,
      description: body.description,
      domainUrl: body.domainUrl,
      audience: body.audience,
      tone: body.tone,
      contacts: body.contacts,
      productsOrServices: body.productsOrServices,
      publishingRules: body.publishingRules,
      memorySummary: body.memorySummary,
      customInstructions: body.customInstructions,
      enabledAgents: body.enabledAgents,
      agentSettings: body.agentSettings
    });
    const store = await hydrateProjectKnowledge();
    return NextResponse.json({
      ok: true,
      project,
      projectProfiles: Object.values(store.projects)
    });
  }

  if (body.action === 'save_skill' || body.action === 'toggle_skill') {
    if (body.action === 'toggle_skill' && body.skillId) {
      const currentStore = await hydrateProjectKnowledge();
      const target = currentStore.skills.find((s) => s.id === body.skillId);
      if (!target) {
        return NextResponse.json({ ok: false, error: 'Skill not found' }, { status: 404 });
      }
      const skill = await upsertSkillDoc({
        id: target.id,
        slug: target.slug,
        name: target.name,
        description: target.description,
        scope: target.scope,
        workspaceId: target.workspaceId,
        enabled: body.enabled !== undefined ? body.enabled : !target.enabled,
        content: target.content
      });
      const nextStore = await hydrateProjectKnowledge();
      return NextResponse.json({ ok: true, skill, skills: nextStore.skills });
    }

    const name = (body.name || '').trim();
    const content = (body.content || '').trim();
    if (!name || !content) {
      return NextResponse.json(
        { ok: false, error: 'Skill name and SKILL.md content are required' },
        { status: 400 }
      );
    }
    const skill = await upsertSkillDoc({
      id: body.skillId,
      slug: body.slug,
      name,
      description: body.description,
      scope: body.scope === 'project' ? 'project' : 'global',
      workspaceId: body.workspaceId,
      enabled: body.enabled,
      content
    });
    const nextStore = await hydrateProjectKnowledge();
    return NextResponse.json({ ok: true, skill, skills: nextStore.skills });
  }

  return NextResponse.json({ ok: false, error: 'Unsupported action' }, { status: 400 });
}

export async function DELETE(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const skillId = (url.searchParams.get('skillId') || url.searchParams.get('id') || '').trim();
  if (!skillId) {
    return NextResponse.json({ ok: false, error: 'skillId is required' }, { status: 400 });
  }
  const res = await deleteSkillDoc(skillId);
  const store = await hydrateProjectKnowledge();
  return NextResponse.json({ ok: true, deleted: res.deleted, skills: store.skills });
}
