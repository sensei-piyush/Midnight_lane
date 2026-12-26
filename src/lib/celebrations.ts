import {
  CELEBRATIONS,
  CELEBRATION_IDS,
  LIMITS,
  findModerationIssue,
  formatSeasonLabel,
  getCelebration,
  getSeasonYear,
  validateDisplayName,
  validateResolutionInput,
} from '../../shared/wall-data.mjs';
import type {
  Celebration,
  CelebrationId,
  CelebrationGlyphName,
  FieldErrors,
  ResolutionInput,
} from './types';

export const celebrationList = CELEBRATIONS as Celebration[];
export const celebrationIds = CELEBRATION_IDS as CelebrationId[];
export const limits = LIMITS as {
  nameMin: number;
  nameMax: number;
  resolutionMin: number;
  resolutionMax: number;
  cheersMax: number;
};

export function findCelebration(id: string | null | undefined): Celebration {
  return celebrationList.find((item) => item.id === id) ?? celebrationList[0];
}

export function glyphFor(id: string): CelebrationGlyphName {
  return findCelebration(id).glyph;
}

export { findModerationIssue, formatSeasonLabel, getCelebration, getSeasonYear, validateDisplayName };

export type SharedValidationResult = {
  ok: boolean;
  value: ResolutionInput;
  errors: FieldErrors;
};

export function validateInput(raw: unknown): SharedValidationResult {
  return validateResolutionInput(raw) as SharedValidationResult;
}
