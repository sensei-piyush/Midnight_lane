export type SectionId = 'journey' | 'promise' | 'wall';

interface SectionRailProps {
  active: SectionId;
}

const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: 'journey', label: 'The lane' },
  { id: 'promise', label: 'Your promise' },
  { id: 'wall', label: 'The wall' },
];

/** Fixed chapter markers on the right edge (desktop). */
export default function SectionRail({ active }: SectionRailProps) {
  return (
    <nav className="section-rail" aria-label="Chapters">
      {SECTIONS.map((section, index) => {
        const isActive = active === section.id;
        return (
          <a
            key={section.id}
            href={`#${section.id}`}
            className={`section-rail__item ${isActive ? 'is-active' : ''}`}
            aria-current={isActive ? 'true' : undefined}
            aria-label={`${String(index + 1).padStart(2, '0')} — ${section.label}`}
          >
            <span className="section-rail__label">{section.label}</span>
            <span className="section-rail__dot" aria-hidden="true" />
          </a>
        );
      })}
    </nav>
  );
}
