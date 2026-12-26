export function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

export function formatRelativeTime(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return 'recently';

  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 45) return 'just now';

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;

  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w ago`;

  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;

  return `${Math.floor(days / 365)}y ago`;
}

export function formatFullDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function getInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : '✦';
}

export interface CountdownInfo {
  arrived: boolean;
  days: number;
  hours: number;
  minutes: number;
  short: string;
  long: string;
}

/**
 * Time remaining until January 1 of the season year. After midnight the
 * countdown reads as "arrived" instead of going negative.
 */
export function getCountdown(year: number, now: Date = new Date()): CountdownInfo {
  const target = new Date(year, 0, 1, 0, 0, 0, 0).getTime();
  const diff = target - now.getTime();

  if (diff <= 0) {
    return {
      arrived: true,
      days: 0,
      hours: 0,
      minutes: 0,
      short: 'The new year is here',
      long: 'Midnight has arrived. The year is yours.',
    };
  }

  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  let short: string;
  if (days >= 1) short = `${days} ${days === 1 ? 'day' : 'days'} to midnight`;
  else if (hours >= 1) short = `${hours} ${hours === 1 ? 'hour' : 'hours'} to midnight`;
  else short = `${Math.max(1, minutes)} ${minutes === 1 ? 'minute' : 'minutes'} to midnight`;

  const long = days >= 1 ? `${days}d ${hours}h ${minutes}m` : `${hours}h ${minutes}m`;

  return { arrived: false, days, hours, minutes, short, long };
}

export function hexToRgba(hex: string, alpha: number): string {
  const normalized = hex.replace('#', '');
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((char) => char + char)
          .join('')
      : normalized;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value)) return `rgba(255, 255, 255, ${alpha})`;
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
