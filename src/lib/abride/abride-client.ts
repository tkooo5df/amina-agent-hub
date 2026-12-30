import 'server-only';

export function getAbrideConfig() {
  const siteUrl = (
    process.env.ABRIDE_SITE_URL ||
    process.env.NEXT_PUBLIC_ABRIDE_SITE_URL ||
    'https://abride.online'
  )
    .trim()
    .replace(/\/+$/, '');

  const supabaseUrl = (
    process.env.ABRIDE_SUPABASE_URL ||
    'https://kobsavfggcnfemdzsnpj.supabase.co'
  )
    .trim()
    .replace(/\/+$/, '');

  const supabaseKey = (
    process.env.ABRIDE_SUPABASE_SECRET_KEY ||
    process.env.ABRIDE_SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();

  const apiKey = (
    process.env.ABRIDE_AGENT_API_KEY ||
    process.env.AMINA_AGENT_API_KEY ||
    ''
  ).trim();

  return { siteUrl, supabaseUrl, supabaseKey, apiKey };
}

export function isAbrideConfigured(): boolean {
  const { supabaseUrl, supabaseKey } = getAbrideConfig();
  return Boolean(supabaseUrl && supabaseKey);
}

interface SbFetchOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  prefer?: string;
  timeoutMs?: number;
}

async function abrideSbRequest<T = unknown>(
  path: string,
  options: SbFetchOptions = {}
): Promise<{ ok: boolean; status: number; data?: T; count?: number; error?: string }> {
  const { supabaseUrl, supabaseKey } = getAbrideConfig();
  if (!supabaseKey) {
    return {
      ok: false,
      status: 503,
      error: 'ABRIDE_SUPABASE_SECRET_KEY is missing in AMINA_AGENT_HUB environment.'
    };
  }

  try {
    const headers: Record<string, string> = {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`
    };
    if (options.prefer) headers.Prefer = options.prefer;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${supabaseUrl}/rest/v1${path}`, {
      method: options.method || 'GET',
      signal: AbortSignal.timeout(options.timeoutMs ?? 12000),
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
    });

    const contentRange = res.headers.get('content-range');
    let totalCount: number | undefined;
    if (contentRange && contentRange.includes('/')) {
      const parsed = Number(contentRange.split('/')[1]);
      if (Number.isFinite(parsed)) totalCount = parsed;
    }

    const text = await res.text();
    let json: unknown = undefined;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
    }

    if (!res.ok) {
      const msg =
        json && typeof json === 'object' && 'message' in json
          ? String((json as { message?: unknown }).message)
          : `abride Supabase HTTP ${res.status}`;
      return { ok: false, status: res.status, error: msg };
    }

    return { ok: true, status: res.status, data: json as T, count: totalCount };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

async function countRows(table: string, filter = ''): Promise<number> {
  const qs = filter ? `${filter}&select=id&limit=1` : 'select=id&limit=1';
  const res = await abrideSbRequest<unknown[]>(`/${table}?${qs}`, { prefer: 'count=exact' });
  return res.count ?? 0;
}

async function logAbrideAdminAction(params: {
  action: string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
}) {
  try {
    await abrideSbRequest('/admin_logs', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        action: params.action,
        target_type: params.targetType || null,
        target_id: params.targetId || null,
        details: { source: 'amina_agent_hub', ...(params.details || {}) }
      }
    });
  } catch {
    // Non-fatal logging failure
  }
}

export interface AbrideOverview {
  ok: boolean;
  error?: string;
  siteUrl: string;
  today: string;
  counts?: {
    usersTotal: number;
    driversTotal: number;
    driversOnline: number;
    driversPendingVerification: number;
    suspendedUsers: number;
    passengersTotal: number;
    vehiclesTotal: number;
    tripsTotal: number;
    tripsActive: number;
    bookingsTotal: number;
    bookingsPending: number;
    bookingsToday: number;
    rideRequestsTotal: number;
    rideRequestsSearching: number;
    notificationsTotal: number;
  };
  appConfig?: Array<{ key: string; value: unknown; updated_at: string | null }>;
}

export async function fetchAbrideOverview(): Promise<AbrideOverview> {
  const { siteUrl } = getAbrideConfig();
  const today = new Date().toISOString().slice(0, 10);
  if (!isAbrideConfigured()) {
    return {
      ok: false,
      siteUrl,
      today,
      error: 'ABRIDE_SUPABASE_SECRET_KEY is not configured.'
    };
  }

  try {
    const [
      usersTotal,
      driversTotal,
      driversOnline,
      driversPendingVerification,
      suspendedUsers,
      passengersTotal,
      vehiclesTotal,
      tripsTotal,
      tripsActive,
      bookingsTotal,
      bookingsPending,
      bookingsToday,
      rideRequestsTotal,
      rideRequestsSearching,
      notificationsTotal,
      configRes
    ] = await Promise.all([
      countRows('profiles'),
      countRows('profiles', 'role=eq.driver'),
      countRows('profiles', 'role=eq.driver&driver_online=eq.true'),
      countRows('profiles', 'role=eq.driver&is_verified=eq.false'),
      countRows('profiles', 'account_suspended=eq.true'),
      countRows('profiles', 'role=eq.passenger'),
      countRows('vehicles'),
      countRows('trips'),
      countRows('trips', 'status=in.(active,scheduled)'),
      countRows('bookings'),
      countRows('bookings', 'status=eq.pending'),
      countRows('bookings', `created_at=gte.${today}T00:00:00Z`),
      countRows('ride_requests'),
      countRows('ride_requests', 'status=in.(searching,open,pending)'),
      countRows('notifications'),
      abrideSbRequest<Array<{ key: string; value: unknown; updated_at: string | null }>>(
        '/app_config?select=key,value,updated_at'
      )
    ]);

    return {
      ok: true,
      siteUrl,
      today,
      counts: {
        usersTotal,
        driversTotal,
        driversOnline,
        driversPendingVerification,
        suspendedUsers,
        passengersTotal,
        vehiclesTotal,
        tripsTotal,
        tripsActive,
        bookingsTotal,
        bookingsPending,
        bookingsToday,
        rideRequestsTotal,
        rideRequestsSearching,
        notificationsTotal
      },
      appConfig: configRes.ok && Array.isArray(configRes.data) ? configRes.data : []
    };
  } catch (err) {
    return {
      ok: false,
      siteUrl,
      today,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function searchAbrideUsers(params: {
  query?: string;
  role?: 'driver' | 'passenger' | 'admin' | 'all';
  onlyOnlineDrivers?: boolean;
  onlyUnverifiedDrivers?: boolean;
  onlySuspended?: boolean;
  limit?: number;
}) {
  const limit = Math.min(50, Math.max(1, params.limit ?? 15));
  const filters: string[] = [
    'select=id,full_name,first_name,last_name,email,phone,role,wilaya,ksar,is_verified,driver_online,is_driver_active,account_suspended,average_rating,completed_trips_as_driver,total_trips_as_passenger,vehicle_brand,vehicle_model,vehicle_plate,default_trip_price,created_at',
    'order=created_at.desc',
    `limit=${limit}`
  ];

  if (params.role && params.role !== 'all') filters.push(`role=eq.${encodeURIComponent(params.role)}`);
  if (params.onlyOnlineDrivers) filters.push('driver_online=eq.true');
  if (params.onlyUnverifiedDrivers) filters.push('is_verified=eq.false');
  if (params.onlySuspended) filters.push('account_suspended=eq.true');
  if (params.query?.trim()) {
    const q = encodeURIComponent(`*${params.query.trim().replace(/[(),]/g, ' ')}*`);
    filters.push(`or=(full_name.ilike.${q},email.ilike.${q},phone.ilike.${q},wilaya.ilike.${q},vehicle_plate.ilike.${q})`);
  }

  const res = await abrideSbRequest<Record<string, unknown>[]>(`/profiles?${filters.join('&')}`, {
    prefer: 'count=exact'
  });
  return {
    ok: res.ok,
    totalMatched: res.count ?? (Array.isArray(res.data) ? res.data.length : 0),
    users: res.data || [],
    error: res.error
  };
}

export async function mutateAbrideUser(params: {
  userId: string;
  action: 'verify' | 'unverify' | 'suspend' | 'unsuspend' | 'activate_driver' | 'deactivate_driver';
  reason?: string;
  actor?: string;
}) {
  const userId = params.userId.trim();
  if (!userId) return { ok: false, error: 'userId is required' };

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (params.action === 'verify') {
    patch.is_verified = true;
    patch.account_suspended = false;
    patch.is_driver_active = true;
  } else if (params.action === 'unverify') {
    patch.is_verified = false;
  } else if (params.action === 'suspend') {
    patch.account_suspended = true;
  } else if (params.action === 'unsuspend') {
    patch.account_suspended = false;
  } else if (params.action === 'activate_driver') {
    patch.is_driver_active = true;
    patch.account_suspended = false;
    patch.is_verified = true;
  } else if (params.action === 'deactivate_driver') {
    patch.is_driver_active = false;
  }

  const res = await abrideSbRequest<Record<string, unknown>[]>(
    `/profiles?id=eq.${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      prefer: 'return=representation',
      body: patch
    }
  );
  if (!res.ok) return res;

  if (params.action === 'suspend') {
    await abrideSbRequest('/account_suspensions', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        user_id: userId,
        suspension_type: 'manual_admin',
        suspension_reason: params.reason || 'Suspended via Amina Agent Hub',
        suspended_at: new Date().toISOString()
      }
    });
  } else if (params.action === 'unsuspend' || params.action === 'verify' || params.action === 'activate_driver') {
    await abrideSbRequest(
      `/notifications?user_id=eq.${encodeURIComponent(userId)}&type=eq.account_suspended`,
      { method: 'DELETE', prefer: 'return=minimal' }
    );
  }

  await logAbrideAdminAction({
    action: `agent_user_${params.action}`,
    targetType: 'profile',
    targetId: userId,
    details: { actor: params.actor || 'amina', reason: params.reason || null }
  });

  return {
    ok: true,
    user: Array.isArray(res.data) ? res.data[0] || null : null
  };
}

export async function updateAbrideUserProfile(params: {
  userId: string;
  updates: {
    first_name?: string;
    last_name?: string;
    full_name?: string;
    phone?: string | null;
    email?: string;
    wilaya?: string;
    commune?: string;
    ksar?: string | null;
    age?: number | null;
    role?: 'passenger' | 'driver' | 'admin';
    is_verified?: boolean;
    account_suspended?: boolean;
    is_driver_active?: boolean;
    default_trip_price?: number | null;
    vehicle_brand?: string;
    vehicle_model?: string;
    vehicle_year?: number | null;
    vehicle_color?: string;
    vehicle_plate?: string;
    vehicle_seats?: number | null;
    vehicle_category?: string;
  };
  actor?: string;
}) {
  const userId = params.userId.trim();
  if (!userId) return { ok: false, error: 'userId is required' };

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString()
  };

  const allowedKeys = [
    'first_name',
    'last_name',
    'full_name',
    'phone',
    'email',
    'wilaya',
    'commune',
    'ksar',
    'age',
    'role',
    'is_verified',
    'account_suspended',
    'is_driver_active',
    'default_trip_price',
    'vehicle_brand',
    'vehicle_model',
    'vehicle_year',
    'vehicle_color',
    'vehicle_plate',
    'vehicle_seats',
    'vehicle_category'
  ] as const;

  for (const key of allowedKeys) {
    const val = params.updates[key];
    if (val !== undefined) {
      patch[key] = val;
    }
  }

  if (
    patch.full_name === undefined &&
    (typeof patch.first_name === 'string' || typeof patch.last_name === 'string')
  ) {
    const combined = `${String(patch.first_name || '').trim()} ${String(patch.last_name || '').trim()}`.trim();
    if (combined) patch.full_name = combined;
  }

  const res = await abrideSbRequest<Record<string, unknown>[]>(
    `/profiles?id=eq.${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      prefer: 'return=representation',
      body: patch
    }
  );
  if (!res.ok) return res;

  if (patch.account_suspended === false) {
    await abrideSbRequest(
      `/notifications?user_id=eq.${encodeURIComponent(userId)}&type=eq.account_suspended`,
      { method: 'DELETE', prefer: 'return=minimal' }
    );
  }

  await logAbrideAdminAction({
    action: 'agent_user_profile_updated',
    targetType: 'profile',
    targetId: userId,
    details: { actor: params.actor || 'amina', updatedFields: Object.keys(patch) }
  });

  return {
    ok: true,
    user: Array.isArray(res.data) ? res.data[0] || null : null
  };
}

export async function listAbrideTrips(params: {
  status?: string;
  fromWilaya?: string;
  toWilaya?: string;
  date?: string;
  limit?: number;
}) {
  const limit = Math.min(50, Math.max(1, params.limit ?? 15));
  const filters: string[] = [
    'select=id,driver_id,from_wilaya_name,to_wilaya_name,from_ksar,to_ksar,departure_date,departure_time,price_per_seat,total_seats,available_seats,status,is_bus_trip,is_round_trip,cancellation_reason,created_at',
    'order=created_at.desc',
    `limit=${limit}`
  ];
  if (params.status?.trim()) filters.push(`status=eq.${encodeURIComponent(params.status.trim())}`);
  if (params.fromWilaya?.trim()) {
    filters.push(`from_wilaya_name=ilike.${encodeURIComponent(`*${params.fromWilaya.trim()}*`)}`);
  }
  if (params.toWilaya?.trim()) {
    filters.push(`to_wilaya_name=ilike.${encodeURIComponent(`*${params.toWilaya.trim()}*`)}`);
  }
  if (params.date?.trim()) filters.push(`departure_date=eq.${encodeURIComponent(params.date.trim())}`);

  const res = await abrideSbRequest<Record<string, unknown>[]>(`/trips?${filters.join('&')}`, {
    prefer: 'count=exact'
  });
  return {
    ok: res.ok,
    totalMatched: res.count ?? (Array.isArray(res.data) ? res.data.length : 0),
    trips: res.data || [],
    error: res.error
  };
}

export async function mutateAbrideTrip(params: {
  tripId: string;
  status?: string;
  pricePerSeat?: number;
  availableSeats?: number;
  cancellationReason?: string;
  actor?: string;
}) {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (params.status !== undefined) patch.status = params.status;
  if (params.pricePerSeat !== undefined) patch.price_per_seat = params.pricePerSeat;
  if (params.availableSeats !== undefined) patch.available_seats = params.availableSeats;
  if (params.cancellationReason !== undefined) patch.cancellation_reason = params.cancellationReason;

  const res = await abrideSbRequest<Record<string, unknown>[]>(
    `/trips?id=eq.${encodeURIComponent(params.tripId)}`,
    {
      method: 'PATCH',
      prefer: 'return=representation',
      body: patch
    }
  );
  if (!res.ok) return res;

  await logAbrideAdminAction({
    action: 'agent_trip_update',
    targetType: 'trip',
    targetId: params.tripId,
    details: { actor: params.actor || 'amina', patch }
  });

  return { ok: true, trip: Array.isArray(res.data) ? res.data[0] || null : null };
}

export async function listAbrideBookings(params: {
  status?: string;
  tripId?: string;
  limit?: number;
}) {
  const limit = Math.min(50, Math.max(1, params.limit ?? 15));
  const filters: string[] = [
    'select=id,trip_id,passenger_id,driver_id,pickup_location,destination_location,from_ksar,seats_booked,total_amount,payment_method,status,pickup_time,receipt_code,cancellation_reason,created_at',
    'order=created_at.desc',
    `limit=${limit}`
  ];
  if (params.status?.trim()) filters.push(`status=eq.${encodeURIComponent(params.status.trim())}`);
  if (params.tripId?.trim()) filters.push(`trip_id=eq.${encodeURIComponent(params.tripId.trim())}`);

  const res = await abrideSbRequest<Record<string, unknown>[]>(`/bookings?${filters.join('&')}`, {
    prefer: 'count=exact'
  });
  return {
    ok: res.ok,
    totalMatched: res.count ?? (Array.isArray(res.data) ? res.data.length : 0),
    bookings: res.data || [],
    error: res.error
  };
}

export async function mutateAbrideBooking(params: {
  bookingId: string;
  status: string;
  cancellationReason?: string;
  actor?: string;
}) {
  const patch: Record<string, unknown> = {
    status: params.status,
    updated_at: new Date().toISOString()
  };
  if (params.cancellationReason) patch.cancellation_reason = params.cancellationReason;

  const res = await abrideSbRequest<Record<string, unknown>[]>(
    `/bookings?id=eq.${encodeURIComponent(params.bookingId)}`,
    {
      method: 'PATCH',
      prefer: 'return=representation',
      body: patch
    }
  );
  if (!res.ok) return res;

  await logAbrideAdminAction({
    action: 'agent_booking_update',
    targetType: 'booking',
    targetId: params.bookingId,
    details: { actor: params.actor || 'amina', status: params.status, reason: params.cancellationReason || null }
  });

  return { ok: true, booking: Array.isArray(res.data) ? res.data[0] || null : null };
}

export async function listAbrideRideRequests(params: {
  status?: string;
  originWilaya?: string;
  destinationWilaya?: string;
  limit?: number;
}) {
  const limit = Math.min(50, Math.max(1, params.limit ?? 15));
  const filters: string[] = [
    'select=id,passenger_id,driver_id,origin_wilaya,destination_wilaya,from_ksar,departure_date,departure_time,seats_needed,status,created_at',
    'order=created_at.desc',
    `limit=${limit}`
  ];
  if (params.status?.trim()) filters.push(`status=eq.${encodeURIComponent(params.status.trim())}`);
  if (params.originWilaya?.trim()) {
    filters.push(`origin_wilaya=ilike.${encodeURIComponent(`*${params.originWilaya.trim()}*`)}`);
  }
  if (params.destinationWilaya?.trim()) {
    filters.push(`destination_wilaya=ilike.${encodeURIComponent(`*${params.destinationWilaya.trim()}*`)}`);
  }

  const res = await abrideSbRequest<Record<string, unknown>[]>(`/ride_requests?${filters.join('&')}`, {
    prefer: 'count=exact'
  });
  return {
    ok: res.ok,
    totalMatched: res.count ?? (Array.isArray(res.data) ? res.data.length : 0),
    rideRequests: res.data || [],
    error: res.error
  };
}

export async function sendAbrideNotification(params: {
  userId?: string;
  roleTarget?: 'all' | 'driver' | 'passenger';
  title: string;
  message: string;
  type?: string;
  category?: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  actor?: string;
  maxRecipients?: number;
}) {
  const now = new Date().toISOString();
  let userIds: string[] = [];

  if (params.userId?.trim()) {
    userIds = [params.userId.trim()];
  } else {
    const cap = Math.min(200, Math.max(1, params.maxRecipients ?? 50));
    const roleFilter =
      params.roleTarget && params.roleTarget !== 'all'
        ? `&role=eq.${encodeURIComponent(params.roleTarget)}`
        : '';
    const usersRes = await abrideSbRequest<Array<{ id: string }>>(
      `/profiles?select=id&account_suspended=eq.false${roleFilter}&limit=${cap}`
    );
    if (!usersRes.ok || !Array.isArray(usersRes.data)) {
      return { ok: false, error: usersRes.error || 'Failed to resolve notification recipients' };
    }
    userIds = usersRes.data.map((u) => u.id).filter(Boolean);
  }

  if (userIds.length === 0) {
    return { ok: false, error: 'No matching recipients found.' };
  }

  const rows = userIds.map((uid) => ({
    user_id: uid,
    title: params.title.trim(),
    message: params.message.trim(),
    type: params.type || 'info',
    category: params.category || 'system',
    priority: params.priority || 'normal',
    is_read: false,
    status: 'sent',
    created_at: now
  }));

  const res = await abrideSbRequest('/notifications', {
    method: 'POST',
    prefer: 'return=minimal',
    body: rows
  });
  if (!res.ok) return res;

  await logAbrideAdminAction({
    action: 'agent_send_notification',
    targetType: 'notification',
    details: {
      actor: params.actor || 'amina',
      recipientsCount: userIds.length,
      roleTarget: params.roleTarget || (params.userId ? 'single' : 'all'),
      title: params.title
    }
  });

  return { ok: true, sentCount: userIds.length };
}

export async function getAbrideAppConfig() {
  const res = await abrideSbRequest<Array<{ key: string; value: unknown; updated_at: string | null }>>(
    '/app_config?select=key,value,updated_at'
  );
  return { ok: res.ok, configs: res.data || [], error: res.error };
}

export async function updateAbrideAppConfig(params: {
  key: string;
  value: Record<string, unknown>;
  actor?: string;
}) {
  const key = params.key.trim();
  if (!key) return { ok: false, error: 'key is required' };
  const now = new Date().toISOString();
  const res = await abrideSbRequest('/app_config', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=representation',
    body: { key, value: params.value, updated_at: now }
  });
  if (!res.ok) return res;

  await logAbrideAdminAction({
    action: 'agent_app_config_update',
    targetType: 'app_config',
    targetId: key,
    details: { actor: params.actor || 'amina', value: params.value }
  });

  return { ok: true, config: res.data };
}

export async function listAbrideAdminLogs(limit = 20) {
  const cap = Math.min(50, Math.max(1, limit));
  const res = await abrideSbRequest<Record<string, unknown>[]>(
    `/admin_logs?select=id,admin_id,action,target_type,target_id,details,created_at&order=created_at.desc&limit=${cap}`
  );
  return { ok: res.ok, logs: res.data || [], error: res.error };
}
