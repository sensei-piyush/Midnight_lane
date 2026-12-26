/**
 * Shared between the browser app and the Node server.
 * Plain ESM JavaScript so both can import it without a build step.
 */

export const CELEBRATIONS = [
  {
    id: 'cozy',
    label: 'Cozy at home',
    blurb: 'Warm drink, soft blanket, nowhere to be.',
    accent: '#ffc978',
    glyph: 'home',
  },
  {
    id: 'friends',
    label: 'With friends',
    blurb: 'Loud music, inside jokes, people you chose.',
    accent: '#ff9b9b',
    glyph: 'friends',
  },
  {
    id: 'family',
    label: 'Family night',
    blurb: 'The same table, the same stories, all of us.',
    accent: '#f2ddb0',
    glyph: 'heart',
  },
  {
    id: 'out',
    label: 'Out & about',
    blurb: 'City lights, cold air, a little sparkle.',
    accent: '#9cd8ff',
    glyph: 'sparkles',
  },
  {
    id: 'quiet',
    label: 'Somewhere quiet',
    blurb: 'Just you, the night, and a little room to think.',
    accent: '#b8b2ff',
    glyph: 'moon',
  },
];

export const CELEBRATION_IDS = CELEBRATIONS.map((celebration) => celebration.id);

export const LIMITS = Object.freeze({
  nameMin: 1,
  nameMax: 28,
  resolutionMin: 8,
  resolutionMax: 180,
  cheersMax: 9999,
});

export function getCelebration(id) {
  return CELEBRATIONS.find((celebration) => celebration.id === id) ?? null;
}

/**
 * The New Year the site is currently walking toward.
 * In December we look ahead to next year; from January onward we celebrate
 * the year we are already in.
 */
export function getSeasonYear(now = new Date()) {
  const year = now.getFullYear();
  return now.getMonth() === 11 ? year + 1 : year;
}

export function formatSeasonLabel(year) {
  return `${year - 1} → ${year}`;
}

function cleanSingleLine(value) {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMultiline(value) {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function codePointLength(value) {
  return Array.from(value).length;
}

/**
 * Validate and normalise untrusted input from the form or API.
 * Returns the cleaned values with errors keyed by field.
 */
export function validateResolutionInput(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const name = typeof source.name === 'string' ? cleanSingleLine(source.name) : '';
  const celebration = typeof source.celebration === 'string' ? source.celebration.trim() : '';
  const text = typeof source.text === 'string' ? cleanMultiline(source.text) : '';

  const errors = {};

  if (!name) {
    errors.name = 'Please tell us what to call you.';
  } else if (codePointLength(name) > LIMITS.nameMax) {
    errors.name = `Keep your name to ${LIMITS.nameMax} characters or fewer.`;
  }

  if (!CELEBRATION_IDS.includes(celebration)) {
    errors.celebration = 'Pick the kind of night that feels like yours.';
  }

  const visibleLength = text.replace(/\s+/g, ' ').length;
  if (!text) {
    errors.text = 'Write the promise you want to carry into the new year.';
  } else if (visibleLength < LIMITS.resolutionMin) {
    errors.text = `A little more — at least ${LIMITS.resolutionMin} characters.`;
  } else if (codePointLength(text) > LIMITS.resolutionMax) {
    errors.text = `Keep your promise to ${LIMITS.resolutionMax} characters or fewer.`;
  }

  const ok = Object.keys(errors).length === 0;
  return { ok, value: { name, celebration, text }, errors };
}

/* ------------------------------------------------------------------ */
/*  Moderation — word-level checks for names and resolution text.      */
/*  Whole-token matching (with leetspeak + repeat-collapse variants)    */
/*  keeps ordinary words like "class" safe while catching fuck/         */
/*  f.u.c.k/fuuuck style obfuscations.                                  */
/* ------------------------------------------------------------------ */

const PROFANITY_WORDS = [
  'fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'shithead', 'bullshit',
  'bitch', 'bitches', 'bastard', 'asshole', 'arsehole', 'dick', 'cock', 'pussy',
  'cunt', 'whore', 'slut', 'slutty', 'wanker', 'twat', 'bollocks', 'dipshit',
  'jackass', 'douchebag', 'dumbass', 'fuckhead', 'clusterfuck', 'shitshow',
  'piss', 'pissoff', 'goddamn', 'goddamned',
];

const SEXUAL_WORDS = [
  'porn', 'porno', 'pornography', 'xxx', 'nude', 'naked', 'nudes', 'sex',
  'sexual', 'intercourse', 'erection', 'erect', 'orgasm', 'masturbate',
  'masturbation', 'masturbating', 'blowjob', 'handjob', 'vibrator', 'dildo',
  'semen', 'ejaculate', 'ejaculation', 'paedophile', 'pedophile', 'molester',
  'childmolester', 'rape', 'rapist', 'incest', 'bestiality', 'hardcore',
  'onlyfans', 'stripper',
];

const HATE_WORDS = [
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'retarded', 'kike', 'spic',
  'chink', 'wetback', 'tranny', 'dyke', 'gook', 'raghead', 'paki', 'coon',
];

const IMPERSONATION_WORDS = [
  'admin', 'administrator', 'owner', 'moderator', 'official', 'support',
  'helpdesk', 'staff', 'piyush', 'system', 'bot', 'teamml', 'midnightlane',
];

const SPAM_PHRASES = [
  'free money', 'make money fast', 'earn money fast', 'win cash', 'crypto giveaway',
  'buy followers', 'cheap followers', 'click here to earn', 'work from home and earn',
  'investment opportunity', 'double your money', 'get rich quick',
];

const LEET_MAP = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g',
  '$': 's', '@': 'a', '!': 'i', '+': 't',
};

function moderationTokens(text) {
  const lowered = String(text).toLowerCase();
  const leeted = lowered
    .split('')
    .map((ch) => LEET_MAP[ch] ?? ch)
    .join('');
  const tokens = new Set();
  for (const word of leeted.split(/[^a-z]+/).filter(Boolean)) {
    tokens.add(word);
    tokens.add(word.replace(/(.)\1{2,}/g, '$1$1'));
    tokens.add(word.replace(/(.)\1+/g, '$1'));
  }
  // Punctuation-squashed tokens (f.u.c.k -> fuck) matched as whole tokens only.
  for (const raw of lowered.split(/\s+/)) {
    const squashed = raw
      .split('')
      .map((ch) => LEET_MAP[ch] ?? ch)
      .join('')
      .replace(/[^a-z]/g, '');
    if (squashed) tokens.add(squashed);
  }
  return tokens;
}

const cloneSet = (words) => new Set(words);
const PROFANITY_SET = cloneSet(PROFANITY_WORDS);
const SEXUAL_SET = cloneSet(SEXUAL_WORDS);
const HATE_SET = cloneSet(HATE_WORDS);
const IMPERSONATION_SET = cloneSet(IMPERSONATION_WORDS);

const THREAT_PATTERNS = [
  /\b(kill|murder|hurt|harm|stab|shoot|attack|choke|strangle)\b[^.!?]{0,40}\b(you|u|him|her|them|yourself)\b/,
  /\bi\s+(will|'ll|wanna|want to|am going to|gonna)\s+(kill|murder|hurt|harm|stab|shoot|attack)\b/,
  /\byou\s+(deserve|should)\s+(to\s+)?(die|burn|suffer)\b/,
];

const MODERATION_MESSAGES = {
  name: {
    profanity: 'That name has a swear word in it. Please pick a clean public name.',
    sexual: "That name isn't appropriate for a public wall. Please choose another.",
    hate: 'That name contains language that hurts people. Please choose a kinder one.',
    impersonation: 'That name looks like it belongs to the site team. Please pick your own public name.',
    spam: 'That looks like an advertisement. Please choose a simple public name.',
    threat: 'That name contains a threat. Please choose a kind one instead.',
  },
  text: {
    profanity: "Please keep your promise free of swearing — reword it and try again.",
    sexual: "That content isn't welcome here. Please keep your promise clean and kind.",
    hate: 'That language hurts people. Please reword your promise kindly.',
    impersonation: "Please write your promise in your own words.",
    spam: 'That looks like spam or an advert. Please write a genuine promise.',
    threat: "That sounds like a threat. Please reword your promise kindly.",
  },
};

/**
 * Returns { category, message } when the text breaks a moderation rule,
 * or null when it passes. kind is 'name' or 'text'.
 */
export function findModerationIssue(text, kind = 'text') {
  if (typeof text !== 'string' || !text.trim()) return null;
  const tokens = moderationTokens(text);
  const has = (set) => [...set].some((word) => tokens.has(word));
  const issue = (category) => ({
    category,
    message: MODERATION_MESSAGES[kind]?.[category] ?? MODERATION_MESSAGES.text[category],
  });

  if (kind === 'name' && has(IMPERSONATION_SET)) return issue('impersonation');
  if (has(HATE_SET)) return issue('hate');
  if (has(SEXUAL_SET)) return issue('sexual');
  if (has(PROFANITY_SET)) return issue('profanity');

  const lowered = text.toLowerCase();
  if (THREAT_PATTERNS.some((pattern) => pattern.test(lowered))) return issue('threat');

  const squashed = lowered.replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (SPAM_PHRASES.some((phrase) => squashed.includes(phrase))) return issue('spam');
  if (/(https?:\/\/|www\.)/i.test(text)) return issue('spam');
  if (kind === 'text' && /\b[\w-]+\.(com|net|org|xyz|io|co|me|tv)\b/i.test(text)) return issue('spam');
  if (/(.)\1{13,}/.test(text)) return issue('spam');

  return null;
}

/** Validate a public display name (length, symbols and moderation). */
export function validateDisplayName(raw, options = {}) {
  const name = typeof raw === 'string' ? cleanSingleLine(raw) : '';
  const errors = {};

  if (!name) {
    errors.name = 'Please choose a public name.';
  } else if (codePointLength(name) > LIMITS.nameMax) {
    errors.name = `Keep your public name to ${LIMITS.nameMax} characters or fewer.`;
  } else {
    const issue = findModerationIssue(name, 'name');
    // The allowlisted owner account may use its own name; every other
    // moderation rule still applies to everyone, owner included.
    const blocked =
      issue && !(options.allowImpersonation && issue.category === 'impersonation');
    if (blocked) {
      errors.name = issue.message;
    } else {
      const chars = Array.from(name);
      const letters = chars.filter((ch) => /[\p{L}]/u.test(ch)).length;
      if (letters === 0) {
        errors.name = 'Your public name needs at least a few letters.';
      } else if (chars.length >= 6 && letters / chars.length < 0.6) {
        errors.name = 'Keep your public name mostly letters — fewer symbols and repeats.';
      }
    }
  }

  return { ok: Object.keys(errors).length === 0, value: { name }, errors };
}
