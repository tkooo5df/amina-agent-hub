import React from 'react';
import { isHubAuthenticated } from '@/lib/auth/hub-auth';
import { getHubOverviewSnapshot } from '@/lib/hub/dashboard-data';
import { LoginScreen } from '@/components/LoginScreen';
import { AgentHubClient } from '@/components/AgentHubClient';

export const dynamic = 'force-dynamic';

export default async function HubHomePage() {
  const authenticated = await isHubAuthenticated();
  if (!authenticated) {
    return <LoginScreen initialLocale="ar" />;
  }

  const initialData = await getHubOverviewSnapshot();
  return <AgentHubClient initialData={initialData} />;
}
