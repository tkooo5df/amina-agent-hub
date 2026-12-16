import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createTourismListing,
  fetchTourismHubOverview,
  findTourismListings,
  mutateTourismBooking,
  searchTourismPartners
} from '@/lib/tourism/tourism-client';

describe('Standalone Agent Hub -> GHAEXPLORE Tourism REST API Bridge', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    process.env.TOURISM_API_BASE_URL = 'https://ghaexplore.vercel.app/api/external/agent/v1';
    process.env.TOURISM_AGENT_API_KEY = 'gha_test_secret_key';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('calls /overview?includeHubOverview=true with Bearer token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          catalog: { stays: { total: 3, published: 3, draft: 0 } },
          bookings: { pending: 1, receiptsToVerify: 0, confirmed: 2, monthRevenueDzd: 30000, monthMarginDzd: 4500 },
          auditLogs: []
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchTourismHubOverview('ar');
    expect(res.ok).toBe(true);
    expect(res.catalog?.stays.total).toBe(3);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://ghaexplore.vercel.app/api/external/agent/v1/overview?locale=ar&includeHubOverview=true'
    );
    const headers = new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers);
    expect(headers.get('Authorization')).toBe('Bearer gha_test_secret_key');
  });

  it('routes listings, bookings, and partner actions strictly through HTTP endpoints', async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ ok: true, id: '123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await findTourismListings({ kind: 'accommodation', query: 'oasis', locale: 'fr' });
    await createTourismListing({ kind: 'accommodation', title: 'Oasis Stay', actor: 'agent' });
    await mutateTourismBooking({ action: 'confirm', bookingRefOrId: 'GHA-100', actor: 'agent' });
    await searchTourismPartners({ locale: 'en', query: 'amine', activeOnly: true });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/listings?kind=accommodation&locale=fr&query=oasis');
    expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe('POST');
    expect(String(fetchMock.mock.calls[1][0])).toContain('/listings');
    expect(String(fetchMock.mock.calls[2][0])).toContain('/bookings');
    expect(String(fetchMock.mock.calls[3][0])).toContain('/partners?locale=en&query=amine&activeOnly=true');
  });
});
