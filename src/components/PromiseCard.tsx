import { useState } from 'react';
import type { CSSProperties } from 'react';
import { findCelebration } from '../lib/celebrations';
import { formatFullDate, formatRelativeTime, getInitial } from '../lib/format';
import type { Resolution } from '../lib/types';
import { CelebrationGlyph, IconFlame } from './Icons';

interface PromiseCardProps {
  resolution: Resolution;
  index: number;
  isMine: boolean;
  isCheered: boolean;
  highlighted: boolean;
  onCheer: (resolution: Resolution) => Promise<void>;
}

export default function PromiseCard({
  resolution,
  index,
  isMine,
  isCheered,
  highlighted,
  onCheer,
}: PromiseCardProps) {
  const [pending, setPending] = useState(false);
  const celebration = findCelebration(resolution.celebration);
  const nameId = `promise-name-${resolution.id}`;

  const handleCheer = async () => {
    if (isCheered || pending) return;
    setPending(true);
    try {
      await onCheer(resolution);
    } finally {
      setPending(false);
    }
  };

  const style = {
    '--accent': celebration.accent,
    '--i': Math.min(index, 10),
  } as CSSProperties;

  return (
    <article
      id={`promise-card-${resolution.id}`}
      className={[
        'promise-card',
        highlighted ? 'is-highlighted' : '',
        isMine ? 'is-mine' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={style}
      aria-labelledby={nameId}
    >
      <div className="promise-card__top">
        <div className="promise-card__person">
          <span className="promise-card__avatar" aria-hidden="true">
            {getInitial(resolution.name)}
          </span>
          <div className="promise-card__who">
            <h3 id={nameId} className="promise-card__name">
              {resolution.name}
            </h3>
            <time
              className="promise-card__time"
              dateTime={resolution.createdAt}
              title={formatFullDate(resolution.createdAt)}
            >
              {formatRelativeTime(resolution.createdAt)}
            </time>
          </div>
        </div>
        {isMine && <span className="promise-card__yours">Yours</span>}
      </div>

      <blockquote className="promise-card__quote">
        <p>{resolution.text}</p>
      </blockquote>

      <div className="promise-card__footer">
        <span className="promise-card__celebration">
          <span className="promise-card__celebration-icon" aria-hidden="true">
            <CelebrationGlyph glyph={celebration.glyph} width={14} height={14} />
          </span>
          {celebration.label}
        </span>

        <button
          type="button"
          className={`cheer-button ${isCheered ? 'is-cheered' : ''} ${pending ? 'is-pending' : ''}`}
          onClick={handleCheer}
          disabled={isCheered || pending}
          aria-label={
            isCheered
              ? `You lit a flame for ${resolution.name}’s promise`
              : `Light a flame for ${resolution.name}’s promise`
          }
          title={isCheered ? 'You lit a flame for this promise' : 'Light a flame'}
        >
          <IconFlame width={15} height={15} aria-hidden="true" />
          <span className="cheer-button__count">{resolution.cheers}</span>
        </button>
      </div>
    </article>
  );
}
