import { useRef } from 'react';
import { globeCredits, type GlobeCredit } from '../../globe/environment';
import { usePublishedHeight } from '../../hooks/usePublishedHeight';
import { useCatalogStore, useSettingsStore, useUiStore } from '../../store';

const KNOWN_SITES: [RegExp, string][] = [
  [/opensky/i, 'https://opensky-network.org'],
  [/adsb\.lol/i, 'https://www.adsb.lol'],
];

const TIME_ZONES: GlobeCredit = { label: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' };

function Credit({ label, href }: GlobeCredit) {
  if (!href) return <span>{label}</span>;
  return (
    <a
      className="pointer-events-auto underline decoration-line/40 underline-offset-2 hover:text-ink"
      href={href}
      target="_blank"
      rel="noreferrer"
    >
      {label}
    </a>
  );
}

/** Who made the data and the imagery on screen. Their licences require this to stay visible. */
export function Credits() {
  const ref = useRef<HTMLElement>(null);
  usePublishedHeight(ref, '--credits-height');
  const settings = useSettingsStore((state) => state.settings);
  const days = useUiStore((state) => state.dataDays);
  const loadedDay = useCatalogStore((state) => state.dayDate);
  const zones = useUiStore((state) => state.tzOverlayOpen);
  const stats = useUiStore((state) => state.renderStats);
  const attribution = days.find(({ date }) => date === loadedDay)?.attribution;
  const credits = [...globeCredits(settings), ...(zones ? [TIME_ZONES] : [])]
    .filter((credit, index, all) => all.findIndex(({ label }) => label === credit.label) === index);
  const site = KNOWN_SITES.find(([pattern]) => pattern.test(attribution ?? ''))?.[1];

  return (
    <footer ref={ref} className="over-globe dock-credits pointer-events-none absolute z-10 flex justify-end max-md:justify-start">
      <div className="flex flex-wrap justify-end gap-x-4 gap-y-0.5 bg-space/75 px-4 py-1 text-[0.6875rem] leading-snug text-muted max-md:justify-start">
        {settings.showFps && stats && (
          <span className="figures text-ink">{`${Math.round(stats.fps)} fps, ${stats.tier} quality`}</span>
        )}
        {attribution && <Credit label={attribution} href={site} />}
        {credits.map((credit) => (
          <Credit key={credit.label} {...credit} />
        ))}
      </div>
    </footer>
  );
}
