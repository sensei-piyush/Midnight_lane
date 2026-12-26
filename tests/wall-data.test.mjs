import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CELEBRATIONS,
  CELEBRATION_IDS,
  LIMITS,
  formatSeasonLabel,
  getCelebration,
  getSeasonYear,
  validateResolutionInput,
} from '../shared/wall-data.mjs';

test('getSeasonYear looks ahead in December and stays put from January on', () => {
  assert.equal(getSeasonYear(new Date(2026, 11, 22, 12, 0, 0)), 2027);
  assert.equal(getSeasonYear(new Date(2026, 11, 31, 23, 59, 59)), 2027);
  assert.equal(getSeasonYear(new Date(2027, 0, 1, 0, 0, 0)), 2027);
  assert.equal(getSeasonYear(new Date(2027, 5, 15)), 2027);
  assert.equal(getSeasonYear(new Date(2026, 10, 30)), 2026);
});

test('formatSeasonLabel bridges the old and new year', () => {
  assert.equal(formatSeasonLabel(2027), '2026 → 2027');
});

test('celebration options are complete and unique', () => {
  assert.equal(CELEBRATIONS.length, 5);
  assert.deepEqual(CELEBRATION_IDS, ['cozy', 'friends', 'family', 'out', 'quiet']);
  assert.equal(new Set(CELEBRATION_IDS).size, CELEBRATION_IDS.length);
  for (const celebration of CELEBRATIONS) {
    assert.ok(celebration.label.length > 2);
    assert.ok(celebration.blurb.length > 10);
    assert.match(celebration.accent, /^#[0-9a-f]{6}$/i);
    assert.equal(getCelebration(celebration.id), celebration);
  }
  assert.equal(getCelebration('nope'), null);
});

test('valid input is trimmed, normalised and accepted', () => {
  const result = validateResolutionInput({
    name: '  Aanya   Rao  ',
    celebration: 'cozy',
    text: '  Call   home every Sunday.\r\n\r\n\r\n\r\nAnd really listen.  ',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, {});
  assert.equal(result.value.name, 'Aanya Rao');
  assert.equal(result.value.celebration, 'cozy');
  assert.equal(result.value.text, 'Call home every Sunday.\n\nAnd really listen.');
});

test('missing or unknown fields are rejected with friendly errors', () => {
  const empty = validateResolutionInput({});
  assert.equal(empty.ok, false);
  assert.ok(empty.errors.name);
  assert.ok(empty.errors.celebration);
  assert.ok(empty.errors.text);

  for (const raw of [null, undefined, 'text', 42, []]) {
    const result = validateResolutionInput(raw);
    assert.equal(result.ok, false);
    assert.equal(Object.keys(result.errors).length, 3);
  }

  const badCelebration = validateResolutionInput({
    name: 'Mira',
    celebration: 'fireworks',
    text: 'Read one honest page every morning.',
  });
  assert.equal(badCelebration.ok, false);
  assert.ok(badCelebration.errors.celebration);
  assert.deepEqual(Object.keys(badCelebration.errors), ['celebration']);
});

test('length limits are enforced by code point, not UTF-16 units', () => {
  const tooLongName = validateResolutionInput({
    name: 'a'.repeat(LIMITS.nameMax + 1),
    celebration: 'quiet',
    text: 'Take the long way home once a week.',
  });
  assert.equal(tooLongName.ok, false);
  assert.ok(tooLongName.errors.name);

  const emojiName = validateResolutionInput({
    name: '🌟'.repeat(LIMITS.nameMax),
    celebration: 'friends',
    text: 'Say yes to three things that scare me.',
  });
  assert.equal(emojiName.ok, true, '28 emoji are 28 characters');

  const shortText = validateResolutionInput({
    name: 'Dev',
    celebration: 'out',
    text: 'Be kind',
  });
  assert.equal(shortText.ok, false);
  assert.ok(shortText.errors.text);

  const justEnough = validateResolutionInput({
    name: 'Dev',
    celebration: 'out',
    text: 'Be brave.',
  });
  assert.equal(justEnough.ok, true, '8 characters is the minimum');

  const longText = validateResolutionInput({
    name: 'Dev',
    celebration: 'out',
    text: 'x'.repeat(LIMITS.resolutionMax + 1),
  });
  assert.equal(longText.ok, false);
  assert.ok(longText.errors.text);

  const maxText = validateResolutionInput({
    name: 'Dev',
    celebration: 'out',
    text: 'x'.repeat(LIMITS.resolutionMax),
  });
  assert.equal(maxText.ok, true, 'exactly 180 characters is allowed');
  assert.equal(Array.from(maxText.value.text).length, LIMITS.resolutionMax);
});

test('control characters are stripped and only newlines survive in the resolution', () => {
  const result = validateResolutionInput({
    name: 'Zo\u0000ya\u0007',
    celebration: 'family',
    text: 'Learn Nani\u0008’s recipes.\n\n\r\n\n\nWhile she can still correct me.',
  });

  assert.equal(result.ok, true);
  assert.equal(result.value.name, 'Zoya');
  assert.equal(result.value.text, 'Learn Nani’s recipes.\n\nWhile she can still correct me.');
});

test('no demo resolutions are shipped — the wall starts empty', async () => {
  const wallData = await import('../shared/wall-data.mjs');
  assert.equal('buildSeedResolutions' in wallData, false);
  assert.equal('SEED_ENTRIES' in wallData, false);
});
