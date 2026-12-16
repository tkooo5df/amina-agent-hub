import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildProjectAndSkillsPromptSection,
  createProjectKnowledgeTools,
  deleteSkillDoc,
  getProjectProfile,
  listSkillDocs,
  resetProjectKnowledgeCacheForTests,
  saveCustomGlobalInstructions,
  syncProjectProfilesWithWorkspaces,
  upsertProjectProfile,
  upsertSkillDoc
} from '@/lib/ai/project-knowledge';

describe('Per-Project Memory, Project Instructions & SKILL.md Extensions', () => {
  beforeEach(() => {
    resetProjectKnowledgeCacheForTests();
  });

  it('auto-seeds default project profiles and syncs new FBLIVE workspaces', async () => {
    const abride = await getProjectProfile('abride');
    expect(abride?.workspaceId).toBe('default');
    expect(abride?.customInstructions).toContain('abride');

    const ghex = await getProjectProfile('ws_1795215650945_4666a1');
    expect(ghex?.name).toBe('GHEXPLORE');

    const synced = await syncProjectProfilesWithWorkspaces([
      { id: 'ws_new_brand', name: 'NewBrand', description: 'New Brand workspace' }
    ]);
    const found = synced.find((p) => p.workspaceId === 'ws_new_brand');
    expect(found).toBeDefined();
    expect(found?.name).toBe('NewBrand');
  });

  it('persists per-project memory, project instructions, custom global instructions, and SKILL.md docs', async () => {
    await saveCustomGlobalInstructions('Always greet Boss Amine and verify proof before confirming.');

    await upsertProjectProfile({
      workspaceId: 'default',
      domainUrl: 'https://abride.online',
      contacts: '0782307777',
      memorySummary: 'Abride offers VTC and parcel delivery across Algeria.',
      customInstructions: 'Use Algerian Darija + French transportation terms.'
    });

    const globalSkill = await upsertSkillDoc({
      name: 'Strict Proof Verification',
      scope: 'global',
      content: '# Proof Skill\nNever report success without screenshotUrl or postUrl.'
    });
    const projSkill = await upsertSkillDoc({
      name: 'Abride Promo Copy',
      scope: 'project',
      workspaceId: 'default',
      content: '# Abride Copy\nInclude WhatsApp 0782307777 and app link.'
    });

    const prompt = await buildProjectAndSkillsPromptSection({ activeWorkspaceId: 'default' });
    expect(prompt).toContain('Always greet Boss Amine');
    expect(prompt).toContain('Strict Proof Verification');
    expect(prompt).toContain('Abride Promo Copy');
    expect(prompt).toContain('Abride offers VTC and parcel delivery across Algeria.');
    expect(prompt).toContain('Use Algerian Darija + French transportation terms.');

    // Toggle off and verify disabled skills are excluded from prompt
    await upsertSkillDoc({
      id: globalSkill.id,
      name: globalSkill.name,
      scope: 'global',
      enabled: false,
      content: globalSkill.content
    });
    const promptAfterDisable = await buildProjectAndSkillsPromptSection({ activeWorkspaceId: 'default' });
    expect(promptAfterDisable).not.toContain('Never report success without screenshotUrl');

    // Delete skill
    const delRes = await deleteSkillDoc(projSkill.id);
    expect(delRes.deleted).toBe(true);
    expect((await listSkillDocs({ scope: 'project', workspaceId: 'default' })).length).toBe(0);
  });

  it('exposes getProjectKnowledge, updateProjectKnowledge, and manageSkillMd tools with optional lock enforcement', async () => {
    const tools = createProjectKnowledgeTools(() => ({
      defaultWorkspaceId: 'default',
      lockedWorkspaceId: 'default'
    }));

    const blocked = (await tools.updateProjectKnowledge.execute!(
      { workspaceId: 'ws_1795293458024_91bbab', memorySummary: 'hacked' },
      {} as never
    )) as { ok: boolean; error?: string };
    expect(blocked.ok).toBe(false);

    const upRes = (await tools.manageSkillMd.execute!(
      {
        action: 'upsert',
        name: 'Abride Driver Onboarding',
        scope: 'global',
        content: '# Driver Skill\nAsk driver for car model and wilaya.'
      },
      {} as never
    )) as { ok: boolean; skill: { scope: string; workspaceId?: string } };
    expect(upRes.ok).toBe(true);
    expect(upRes.skill.scope).toBe('project');
    expect(upRes.skill.workspaceId).toBe('default');
  });
});
