import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createTourismListing,
  fetchTourismHubOverview,
  findTourismListings,
  mutateTourismBooking,
  searchTourismPartners
} from '@/lib/tourism/tourism-client';
import { sbFetchTourismHubOverview, sbFindTourismListings } from '@/lib/tourism/tourism-supabase-fallback';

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

  it('provides direct Supabase cloud fallback when GHAEXPLORE HTTP API returns 404 or is unavailable', async () => {
    const fakeTables: Record<string, unknown[]> = {
      accommodations: [
        { id: 'acc-1', slug: 'dar-oasis', title: { ar: 'دار الواحة', en: 'Dar Oasis' }, status: 'published', price_full: 9000, images: [{ url: 'https://img/1.jpg' }] }
      ],
      activities: [],
      dishes: [{ id: 'dish-1', status: 'published' }],
      routes: [],
      articles: [{ id: 'art-1', status: 'published' }],
      partners: [{ id: 'p-1', is_active: true }],
      bookings: [
        { id: 'b-1', status: 'pending', payment_status: 'proof_uploaded', total_price: 9000, commission_total: 1500, start_date: '2026-12-18', created_at: new Date().toISOString() },
        { id: 'b-2', status: 'confirmed', payment_status: 'verified', total_price: 12000, commission_total: 2000, start_date: '2026-12-20', confirmed_at: new Date().toISOString(), created_at: new Date().toISOString() }
      ],
      audit_log: []
    };

    const sbAdminMock = {
      from: (tbl: string) => {
        const rows = fakeTables[tbl] || [];
        const chain: Record<string, unknown> = {
          select: () => chain,
          order: () => chain,
          limit: () => chain,
          eq: () => chain,
          then: (resolve: (val: { data: unknown[]; error: null }) => void) =>
            resolve({ data: rows, error: null })
        };
        return chain;
      }
    };

    const mod = await import('@/lib/supabase/admin');
    vi.spyOn(mod, 'createAdminClient').mockReturnValue(sbAdminMock as never);

    const ov = await sbFetchTourismHubOverview('ar');
    expect(ov.ok).toBe(true);
    expect(ov.catalog?.stays.total).toBe(1);
    expect(ov.catalog?.dishes.total).toBe(1);
    expect(ov.bookings?.pending).toBe(1);
    expect(ov.bookings?.receiptsToVerify).toBe(1);
    expect(ov.bookings?.monthRevenueDzd).toBe(12000);
    expect(ov.bookings?.monthMarginDzd).toBe(2000);

    const listRes = await sbFindTourismListings({ kind: 'accommodation', query: 'واحة', locale: 'ar' });
    expect(listRes.ok).toBe(true);
    expect(listRes.count).toBe(1);
  });
});
