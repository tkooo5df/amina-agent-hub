import React from 'react';
import { isHubAuthenticated } from '@/lib/auth/hub-auth';
import { LoginScreen } from '@/components/LoginScreen';
import { AgentsManagerClient } from '@/components/AgentsManagerClient';
import { getAgentAutomationSnapshot } from '@/lib/ai/agent-automation';
import { ADMIN_VOICE_INSTRUCTIONS } from '@/lib/ai/admin-voice';
import { PUBLISHER_AGENT_INSTRUCTIONS } from '@/lib/ai/publisher-agent';
import { SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS } from '@/lib/ai/social-analytics-agent';
import { SOCIAL_PAGE_MANAGER_INSTRUCTIONS } from '@/lib/ai/social-page-manager-agent';
import { hydrateProjectKnowledge } from '@/lib/ai/project-knowledge';
import { getPublisherWorkspaces } from '@/lib/ai/publisher-client';

export const dynamic = 'force-dynamic';

export default async function AgentsPage() {
  const authenticated = await isHubAuthenticated();
  if (!authenticated) {
    return <LoginScreen initialLocale="ar" />;
  }

  const [snapshot, wsRes, knowledge] = await Promise.all([
    getAgentAutomationSnapshot(),
    getPublisherWorkspaces().catch(() => ({ ok: false as const, status: 0, error: 'offline' })),
    hydrateProjectKnowledge().catch(() => null)
  ]);

  const workspaceMap = new Map<string, string>();
  if (knowledge) {
    for (const p of Object.values(knowledge.projects)) {
      workspaceMap.set(p.workspaceId, p.name || p.workspaceId);
    }
  }
  if (wsRes.ok) {
    for (const ws of wsRes.data.workspaces) {
      workspaceMap.set(ws.id, ws.name);
    }
  }

  const workspaces = Array.from(workspaceMap.entries()).map(([id, name]) => ({ id, name }));
  const projectProfiles = knowledge ? Object.values(knowledge.projects) : [];

  return (
    <AgentsManagerClient
      initialAgents={snapshot.agents}
      initialTasks={snapshot.tasks}
      initialRunLogs={snapshot.runLogs}
      workspaces={workspaces}
      initialProjectProfiles={projectProfiles}
      initialInstructionsMap={{
        amina: ADMIN_VOICE_INSTRUCTIONS,
        social_page_manager: SOCIAL_PAGE_MANAGER_INSTRUCTIONS,
        social_analytics: SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS,
        publisher_bot: PUBLISHER_AGENT_INSTRUCTIONS
      }}
    />
  );
}
