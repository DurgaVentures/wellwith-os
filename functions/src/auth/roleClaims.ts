export const APP_ROLES = [
  'super_admin',
  'owner',
  'manager',
  'cashier',
  'inventory_manager',
  'accounts',
  'dispatch',
  'hr',
  'marketing',
  'telecaller'
] as const;

export type AppRole = (typeof APP_ROLES)[number];

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === 'string' && (APP_ROLES as readonly string[]).includes(value);
}

export function resolveActiveRole(profile: Record<string, unknown> | undefined): AppRole | null {
  if (!profile || profile.status !== 'active' || !isAppRole(profile.role)) return null;
  return profile.role;
}

/**
 * Custom claims are a shared namespace. Preserve claims owned by other
 * integrations and replace only WELLWITH's role claim.
 */
export function mergeRoleClaim(
  existing: Record<string, unknown> | undefined,
  role: AppRole | null
): Record<string, unknown> {
  const next = { ...(existing || {}) };
  if (role) next.role = role;
  else delete next.role;
  return next;
}
