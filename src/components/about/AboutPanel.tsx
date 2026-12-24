import { useId, type ReactNode } from 'react';
import { useIsMobile } from '../../hooks/useMediaQuery';
import { useUiStore } from '../../store';
import { cn } from '../../utils/cn';
import { useFeed } from '../layout/feed';
import { REPOSITORY_URL } from '../layout/Rail';
import { Drawer } from '../ui/Drawer';
import { Icon } from '../ui/Icon';
import { dataFacts } from './dataFacts';

const PORTFOLIO_URL = 'https://exios66.github.io/resume/';
const CASE_STUDY_URL = 'https://exios66.github.io/resume/projects/aeroglobe.html';

const SHORTCUTS: [keys: string[], does: string][] = [
  [['Space'], 'Play or pause'],
  [['/'], 'Search'],
  [['Arrows'], 'Turn the globe'],
  [['+', '−'], 'Zoom'],
  [['Esc'], 'Close a panel'],
  [['?'], 'This panel'],
];

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-3.5 border-t border-line/15 pt-3 text-[0.8125rem]">
      <h3 className="mb-1.5 text-sm font-bold">{title}</h3>
      {children}
    </section>
  );
}

/** A name with its explanation beside it. */
function Fact({ name, className, children }: { name: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 [&+&]:mt-1.5">
      <dt className={className}>{name}</dt>
      <dd className="text-ink/80">{children}</dd>
    </div>
  );
}

/** How the time track draws a kind of data: a solid line, or a hatched band that widens. */
function Mark({ hatched = false }: { hatched?: boolean }) {
  const id = useId();
  return (
    <svg aria-hidden="true" width="56" height="12" fill="currentColor" className="mt-1 block">
      {hatched ? (
        <>
          <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-55)">
            <rect width="7" height="2.6" />
          </pattern>
          <path d="M0 4L56 0V12L0 8Z" fill={`url(#${id})`} />
        </>
      ) : <rect y="3" width="56" height="6" />}
    </svg>
  );
}

/** An outside page, looking like the app's buttons (see ui/Button). */
function ActionLink({ href, primary = false, children }: { href: string; primary?: boolean; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'inline-flex min-h-10 flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-control px-2 text-[0.8125rem] transition',
        primary ? 'bg-accent font-bold text-on-accent hover:brightness-110' : 'border border-line/25 text-ink hover:border-line/50 hover:bg-raised/60',
      )}
    >
      {children}
      <Icon name="external" size={14} />
    </a>
  );
}

/** Who made this, what in it is real, and how it works. */
export function AboutPanel() {
  const isMobile = useIsMobile();
  const days = useUiStore((state) => state.dataDays);
  const { source } = useFeed();
  const { recorded, hasSimulated, simulated, unsure } = dataFacts(days, source);

  return (
    <Drawer id="about" title="About">
      <p>
        Air traffic on a 3D globe, lit from where the Sun stood at that moment. It always says where the data stops
        and the estimates begin.
      </p>
      <p className="mt-2">
        {'Built by '}
        <a href={PORTFOLIO_URL} target="_blank" rel="noreferrer" className="font-bold underline decoration-line/50 underline-offset-[3px] hover:decoration-ink">
          Jack J. Burleson
        </a>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <ActionLink primary href={CASE_STUDY_URL}>Read the case study</ActionLink>
        <ActionLink href={REPOSITORY_URL}>View the code</ActionLink>
      </div>

      <Group title="What is real">
        <dl>
          <Fact className="text-recorded" name={<>Recorded<Mark /></>}>
            {`Positions received from real aircraft${recorded ? ` ${recorded}` : ''}.`}
            {recorded && ' One that crosses an ocean out of range is drawn fainter, between the reports at either end.'}
            {!recorded && !unsure && ' There are none in this copy.'}
          </Fact>
          <Fact className="text-projected" name={<>Projected<Mark hatched /></>}>
            After its last report, an aircraft carries on at its last heading and speed. An estimate, less certain with time.
          </Fact>
          <Fact className="text-muted" name={<>Simulated<Mark /></>}>
            {`Generated flights${simulated ? ` for a sample day, ${simulated}` : ', not real ones'}.`}
            {!hasSimulated && !unsure && ' There are none in this copy.'}
          </Fact>
        </dl>
      </Group>

      <Group title="How it works">
        <dl>
          <Fact className="text-muted" name="Data">A pipeline turns raw reports into static files.</Fact>
          <Fact className="text-muted" name="Motion">A motion model fills the time between reports, and after them.</Fact>
          <Fact className="text-muted" name="Drawing">Instanced WebGL draws the whole fleet in a few draw calls.</Fact>
          <Fact className="text-muted" name="Hosting">No server or key is needed.</Fact>
        </dl>
      </Group>

      {!isMobile && (
        <Group title="Keyboard">
          <dl className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-x-2.5 gap-y-1.5">
            {SHORTCUTS.map(([keys, does]) => (
              <div key={does} className="contents">
                <dt className="flex gap-0.5">
                  {keys.map((key) => (
                    <kbd key={key} className="grid h-5 min-w-5 place-items-center rounded-[4px] border border-line/30 px-1 font-sans text-xs text-muted">{key}</kbd>
                  ))}
                </dt>
                <dd className="text-ink/80">{does}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-muted">Arrows, + and − work once you click the globe or reach it with Tab.</p>
        </Group>
      )}
    </Drawer>
  );
}
