export type CelebrationId = 'cozy' | 'friends' | 'family' | 'out' | 'quiet';

export type CelebrationGlyphName = 'home' | 'friends' | 'heart' | 'sparkles' | 'moon';

export interface Celebration {
  id: CelebrationId;
  label: string;
  blurb: string;
  accent: string;
  glyph: CelebrationGlyphName;
}

export type ResolutionStatus = 'published' | 'pending' | 'rejected' | 'removed';

export interface Resolution {
  id: string;
  name: string;
  celebration: CelebrationId;
  text: string;
  cheers: number;
  createdAt: string;
  userId?: string | null;
  status?: ResolutionStatus;
  locked?: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  status: 'active' | 'restricted' | 'banned';
  warnings: number;
  hasResolution: boolean;
  resolutionStatus: ResolutionStatus | null;
  createdAt?: string;
  lastActivityAt?: string | null;
}

export interface AuthConfig {
  emailEnabled: boolean;
  googleEnabled: boolean;
  supabaseUrl: string | null;
}

export interface MeResponse {
  user: AuthUser;
  isAdmin: boolean;
  needsDisplayName?: boolean;
}

export interface ResolutionInput {
  name: string;
  celebration: CelebrationId;
  text: string;
}

export type FieldErrors = Partial<Record<'name' | 'celebration' | 'text', string>>;

export type WallFilter = 'all' | 'mine' | CelebrationId;

export type StorageMode = 'shared' | 'local';

export interface WallSummary {
  resolutions: Resolution[];
  total: number;
  totalCheers: number;
  year: number;
  storage: StorageMode;
}

export interface CreatedResolution {
  resolution: Resolution;
  storage: StorageMode;
}
