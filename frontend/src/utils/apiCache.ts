const CACHE_PREFIX = 'smartcorp_swr_v1:';

export function buildCacheScope(user?: { id?: number; org_id?: number; role?: string } | null): string {
  if (!user) return 'anon';
  return `${user.org_id ?? 0}:${user.id ?? 0}:${user.role ?? 'none'}`;
}

export function getCachedJson<T>(key: string, scope = 'global'): T | null {
  try {
    const raw = sessionStorage.getItem(`${CACHE_PREFIX}${scope}:${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts: number; data: T };
    return parsed?.data ?? null;
  } catch {
    return null;
  }
}

export function setCachedJson<T>(key: string, data: T, scope = 'global'): void {
  try {
    sessionStorage.setItem(
      `${CACHE_PREFIX}${scope}:${key}`,
      JSON.stringify({ ts: Date.now(), data })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearApiCache(): void {
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Ignore
  }
}
