import type { ReactNode } from 'react';
import { useTheme } from '../../hooks/useTheme';
import { useReducedMotion } from '../../hooks/useMediaQuery';
import {
  AIRCRAFT_SCALE_RANGE, DEFAULT_SETTINGS, useSettingsStore, useUiStore, type DisplaySettings, type GlobeStyle,
} from '../../store';
import { altitudeGradient, type AltitudePalette } from '../../theme/altitude';
import { cn } from '../../utils/cn';
import { altitudeQuantity } from '../../utils/format';
import { Button } from '../ui/Button';
import { Drawer } from '../ui/Drawer';
import { Segmented } from '../ui/Segmented';
import { Slider } from '../ui/Slider';
import { Switch } from '../ui/Switch';
import { GlobePreview } from './GlobePreview';

type SwitchKey = { [K in keyof DisplaySettings]: DisplaySettings[K] extends boolean ? K : never }[keyof DisplaySettings];

const GLOBE_STYLES: { value: GlobeStyle; label: string }[] = [
  { value: 'satellite', label: 'Satellite' },
  { value: 'chart', label: 'Chart' },
  { value: 'street', label: 'Street map' },
];

const PALETTES: { value: AltitudePalette; label: string }[] = [
  { value: 'dusk', label: 'Dusk' },
  { value: 'contrast', label: 'Dark to light' },
];

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-line/15 py-5 first:border-t-0 first:pt-1">
      <h3 className="mb-2 font-bold">{title}</h3>
      {children}
    </section>
  );
}

/** One choice shown as a picture with its name. */
function PictureChoice({ name, label, checked, onChoose, className, children }: {
  name: string;
  label: string;
  checked: boolean;
  onChoose: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label
      className={cn(
        'relative cursor-pointer rounded-control border transition',
        'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
        checked ? 'border-accent bg-raised/60 text-ink' : 'border-line/20 text-muted hover:border-line/45 hover:text-ink',
        className,
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onChoose} className="absolute inset-0 cursor-pointer opacity-0" />
      {children}
      <span className="block text-[0.8125rem]">{label}</span>
    </label>
  );
}

/** The Display drawer: every setting in `DisplaySettings`, plus the time-zone overlay. */
export function DisplayPanel() {
  const { settings, setSettings, resetSettings } = useSettingsStore();
  const tzOverlayOpen = useUiStore((state) => state.tzOverlayOpen);
  const setTzOverlayOpen = useUiStore((state) => state.setTzOverlayOpen);
  const reducedMotion = useReducedMotion();
  const theme = useTheme();
  const daytime = theme === 'day';
  const top = altitudeQuantity(12_192, settings.units);
  const unchanged = !tzOverlayOpen
    && (Object.keys(DEFAULT_SETTINGS) as (keyof DisplaySettings)[]).every((key) => settings[key] === DEFAULT_SETTINGS[key]);

  const toggle = (key: SwitchKey, label: string, hint?: string, disabled = false) => (
    <Switch
      label={label}
      hint={hint}
      checked={settings[key] && !disabled}
      disabled={disabled}
      onChange={(checked) => setSettings({ [key]: checked })}
    />
  );

  return (
    <Drawer id="display" title="Display" summary="Kept in this browser for your next visit.">
      <Group title="Appearance">
        <Segmented
          label="Theme"
          labelHidden
          value={settings.theme}
          options={[{ value: 'night', label: 'Night' }, { value: 'day', label: 'Day' }, { value: 'system', label: 'Match system' }]}
          onChange={(theme) => setSettings({ theme })}
        />
        <fieldset className="mt-4">
          <legend className="mb-1.5">Globe</legend>
          <div className="grid grid-cols-3 gap-2">
            {GLOBE_STYLES.map(({ value, label }) => (
              <PictureChoice
                key={value}
                name="globe-style"
                label={label}
                checked={settings.globeStyle === value}
                onChoose={() => setSettings({ globeStyle: value })}
                className="flex flex-col items-center gap-1.5 pb-2 pt-3"
              >
                <GlobePreview globeStyle={value} />
              </PictureChoice>
            ))}
          </div>
        </fieldset>
      </Group>

      <Group title="Light and sky">
        {toggle('sunlight', 'Real sunlight', 'Day and night as they were at the time on the clock.')}
        {toggle('atmosphere', 'Atmosphere', 'A thin blue edge and haze towards the horizon.')}
        {toggle('stars', 'Stars', daytime ? 'Only in the night theme.' : undefined, daytime)}
        {toggle('glow', 'Glow', daytime ? 'Only in the night theme.' : 'A soft halo around aircraft and city lights.', daytime)}
      </Group>

      <Group title="Map layers">
        {toggle('borders', 'Coastlines and borders')}
        {toggle('airports', 'Airports')}
        {toggle('graticule', 'Latitude and longitude lines')}
        <Switch
          label="Time zones"
          hint="Point at a zone to read its local time."
          checked={tzOverlayOpen}
          onChange={setTzOverlayOpen}
        />
      </Group>

      <Group title="Aircraft">
        <fieldset>
          <legend className="mb-1.5">Altitude colours</legend>
          <div className="grid grid-cols-2 gap-2">
            {PALETTES.map(({ value, label }) => (
              <PictureChoice
                key={value}
                name="altitude-palette"
                label={label}
                checked={settings.altitudePalette === value}
                onChoose={() => setSettings({ altitudePalette: value })}
                className="p-2.5"
              >
                <span aria-hidden="true" className="mb-2 block h-3 rounded-full" style={{ background: altitudeGradient(value, theme) }} />
              </PictureChoice>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted">{`From the ground, left, to above ${top.value} ${top.unit}. Dark to light also reads without colour.`}</p>
        </fieldset>
        <label className="mt-4 block">
          <span className="flex justify-between">
            <span>Size</span>
            <span className="figures text-muted">{Math.round(settings.aircraftScale * 100)}%</span>
          </span>
          <Slider
            aria-label="Aircraft size"
            aria-valuetext={`${Math.round(settings.aircraftScale * 100)}%`}
            min={AIRCRAFT_SCALE_RANGE[0]}
            max={AIRCRAFT_SCALE_RANGE[1]}
            step={0.1}
            value={settings.aircraftScale}
            onChange={(event) => setSettings({ aircraftScale: Number(event.target.value) })}
          />
        </label>
        <Segmented
          label="Trails"
          className="mb-2 mt-2"
          value={settings.trails}
          options={[{ value: 'off', label: 'Off' }, { value: 'short', label: 'Short' }, { value: 'long', label: 'Long' }]}
          onChange={(trails) => setSettings({ trails })}
        />
        {toggle('labels', 'Callsign labels', 'Shown as you zoom in.')}
        {toggle(
          'projectMotion',
          'Projected motion',
          'After the last observation, each aircraft carries on at its last speed and heading for up to an hour. Those positions are estimates.',
        )}
      </Group>

      <Group title="Units and time">
        <Segmented
          label="Units"
          value={settings.units}
          options={[{ value: 'aviation', label: 'Feet and knots' }, { value: 'metric', label: 'Metres and km/h' }]}
          onChange={(units) => setSettings({ units })}
        />
        <Segmented
          label="Clock"
          className="mb-2 mt-4"
          value={settings.clock}
          options={[{ value: 'utc', label: 'UTC' }, { value: 'local', label: 'My time zone' }]}
          onChange={(clock) => setSettings({ clock })}
        />
        {toggle('loop', 'Repeat', 'Start again when playback reaches the end.')}
      </Group>

      <Group title="Performance">
        <Segmented
          label="Detail"
          value={settings.quality}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'high', label: 'High' },
            { value: 'balanced', label: 'Medium' },
            { value: 'low', label: 'Low' },
          ]}
          onChange={(quality) => setSettings({ quality })}
        />
        <p className="mb-2 mt-1.5 text-xs text-muted">Auto lowers the detail when the globe moves unevenly on this device.</p>
        {toggle('autoRotate', 'Turn the globe slowly', reducedMotion ? 'Off because your system asks for less motion.' : 'Until you move it yourself.', reducedMotion)}
        {toggle('showFps', 'Show frame rate')}
      </Group>

      <Button
        disabled={unchanged}
        onClick={() => {
          resetSettings();
          setTzOverlayOpen(false);
        }}
      >
        Reset display settings
      </Button>
    </Drawer>
  );
}
