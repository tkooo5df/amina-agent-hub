export async function register() {
  if (
    process.env.NEXT_RUNTIME === 'nodejs' &&
    process.env.NEXT_PHASE !== 'phase-production-build' &&
    process.env.VITEST !== 'true' &&
    process.env.NODE_ENV !== 'test'
  ) {
    const { assertHubAuthStartup } = await import('@/lib/auth/hub-auth');
    assertHubAuthStartup();
  }
}
