import Reveal from './Reveal';
import Snowfall from './Snowfall';
import { IconShield, IconSparkles, IconStarFour } from './Icons';

interface AboutSectionProps {
  year: number;
}

const CRAFT = [
  {
    title: 'A scrollable 3D winter lane',
    copy: 'A cinematic walk through falling snow, glowing lanterns, cabins and a midnight plaza — built in real time with Three.js, no video, no images.',
  },
  {
    title: 'A wall that remembers',
    copy: 'One locked promise per person, moderated on the server, cheered by strangers — a New Year’s wall that only means something because it can’t be quietly rewritten.',
  },
  {
    title: 'Built end to end',
    copy: 'Frontend, backend, accounts, moderation and an owner control room — designed, coded and deployed by one student, start to finish.',
  },
] as const;

export default function AboutSection({ year }: AboutSectionProps) {
  return (
    <section id="about" className="about" aria-labelledby="about-heading">
      <Snowfall className="about__snow" density={0.5} opacity={0.55} speed={0.8} wind={-5} />
      <div className="container about__inner">
        <Reveal>
          <p className="kicker">
            <span className="kicker__index">04</span>
            About the creator
          </p>
          <h2 id="about-heading" className="section-title about__title">
            Meet the maker
            <br />
            <em>behind the lane.</em>
          </h2>
        </Reveal>

        <div className="about__grid">
          <Reveal delay={100}>
            <div className="about__card">
              <span className="about__avatar" aria-hidden="true">
                <IconStarFour width={30} height={30} />
              </span>
              <h3>Piyush</h3>
              <p className="about__role">Creator · Developer · Designer</p>
              <p className="about__bio">
                A Bachelor of Computer Applications (BCA) student who decided the New Year
                deserved better than a countdown timer. Piyush imagined a snowy lane you could
                actually walk down — then went and built the whole thing: the 3D winter world,
                the scroll-driven story, the signing-in, the moderation, and the glowing wall
                where everyone’s promises come to hang.
              </p>
              <p className="about__bio">
                Midnight Lane is his love letter to everyone who kept going through the year
                behind them — and a small, bright place to promise a little better for the
                one ahead.
              </p>
              <div className="about__tags" aria-label="Highlights">
                <span>BCA Student</span>
                <span>Web Developer</span>
                <span>UI Craftsman</span>
                <span>Midnight Lane — Creator &amp; Owner</span>
              </div>
            </div>
          </Reveal>

          <div className="about__side">
            <Reveal delay={160}>
              <div className="about__quote">
                <IconSparkles width={18} height={18} aria-hidden="true" />
                <blockquote>
                  “One last scroll. A whole year waiting at the end of it.”
                </blockquote>
                <cite>— the first line of the lane, written by Piyush</cite>
              </div>
            </Reveal>
            <div className="about__craft">
              {CRAFT.map((item, index) => (
                <Reveal key={item.title} delay={200 + index * 70}>
                  <article className="about__craft-card">
                    <h3>{item.title}</h3>
                    <p>{item.copy}</p>
                  </article>
                </Reveal>
              ))}
            </div>
            <Reveal delay={420}>
              <a className="about__admin" href="/admin">
                <IconShield width={16} height={16} aria-hidden="true" />
                Owner control room — Admin Panel
              </a>
            </Reveal>
          </div>
        </div>

        <Reveal delay={150}>
          <p className="about__signoff">
            Made with snow, stubbornness and a keyboard — for everyone walking into {year}.
          </p>
        </Reveal>
      </div>
    </section>
  );
}
