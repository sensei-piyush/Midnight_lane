import { WallApiError, requestJson } from './api';
import type { AuthUser, Resolution } from './types';

export interface AdminMe {
  isAdmin: boolean;
  user?: AuthUser;
}

export interface AdminUser extends AuthUser {
  isAdmin: boolean;
  resolutionId: string | null;
}

export interface AdminResolution extends Resolution {
  userEmail: string | null;
  accountStatus: string | null;
}

export interface AuditEntry {
  id: string;
  action: string;
  targetUserId: string | null;
  adminId: string | null;
  adminEmail: string | null;
  reason: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AdminOverview {
  totalUsers: number;
  totalResolutions: number;
  published: number;
  pending: number;
  rejected: number;
  bannedUsers: number;
  restrictedUsers: number;
  totalCheers: number;
  recentActivity: AuditEntry[];
}

export interface SiteSettings {
  submissionsEnabled: boolean;
  moderationMode: 'auto' | 'review';
  profanityFilter: boolean;
}

export async function fetchAdminMe(): Promise<AdminMe> {
  try {
    const raw = await requestJson<unknown>('/admin/me');
    const record = raw as { isAdmin?: boolean; user?: AuthUser };
    return { isAdmin: Boolean(record?.isAdmin), user: record?.user };
  } catch (error) {
    if (error instanceof WallApiError && (error.status === 401 || error.status === 403)) {
      return { isAdmin: false };
    }
    throw error;
  }
}

export async function fetchOverview(): Promise<AdminOverview> {
  return requestJson<AdminOverview>('/admin/overview');
}

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  return requestJson<AdminUser[]>('/admin/users');
}

export async function patchAdminUser(
  id: string,
  patch: { displayName?: string; status?: string; action?: string; reason?: string },
): Promise<void> {
  await requestJson<unknown>(`/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function fetchAdminResolutions(): Promise<AdminResolution[]> {
  return requestJson<AdminResolution[]>('/admin/resolutions');
}

export async function patchAdminResolution(
  id: string,
  patch: {
    name?: string;
    text?: string;
    celebration?: string;
    status?: string;
    locked?: boolean;
    reason?: string;
  },
): Promise<Resolution> {
  const raw = await requestJson<{ resolution: Resolution }>(
    `/admin/resolutions/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return raw.resolution;
}

export async function removeAdminResolution(id: string, reason: string): Promise<void> {
  await requestJson<unknown>(`/admin/resolutions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({ reason }),
  });
}

export async function fetchAudit(): Promise<AuditEntry[]> {
  return requestJson<AuditEntry[]>('/admin/audit');
}

export async function fetchSettings(): Promise<SiteSettings> {
  return requestJson<SiteSettings>('/admin/settings');
}

export async function patchSettings(patch: Partial<SiteSettings>): Promise<SiteSettings> {
  return requestJson<SiteSettings>('/admin/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}
