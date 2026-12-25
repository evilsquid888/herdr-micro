import { asArray, isRecord } from './json.js';

/**
 * The layer this project needs on the pad. Keys bound to `KV_OAI_*` report to
 * the daemon instead of typing, and are the only ones it can light one by one.
 */
const KEYS = [
  ['KV_OAI_AG00', 'KV_OAI_AG01'],
  ['KV_OAI_AG02', 'KV_OAI_AG03', 'KV_OAI_AG04', 'KV_OAI_AG05'],
  ['KV_OAI_ACT06', 'KV_OAI_ACT07', 'KV_OAI_ACT08', 'KV_OAI_ACT09'],
];
/** An ordinary Esc, so it also cancels dictation and works in any app. */
const ESCAPE = 'KC_ESC';
const ENTER = 'KV_OAI_ACT12';
/** The keymap file's order: clockwise, counter-clockwise, press. */
const ENCODERS = [['KV_OAI_ENC_CW', 'KV_OAI_ENC_CC', 'KV_OAI_ENC_CLK']];
const JOYSTICK = { type: 'VENDOR', sectors: [] };
export const LAYER_NAME = 'Herdr';

type Layer = Record<string, unknown> & { layout: Record<string, unknown> };

export type Change = { json: string; changed: boolean; replaces: string[] };

/**
 * `keymap.json` with one layer rebound, everything else exactly as it was.
 *
 * The first key of the bottom row types your dictation shortcut, so it is
 * copied from the first layer rather than chosen here. `replaces` lists bindings that would be lost,
 * so a caller can refuse to overwrite a layer somebody made.
 */
export function withHerdrLayer(json: string, index: number): Change {
  const doc: unknown = JSON.parse(json);
  const layers = activeLayers(doc);
  const layer = layers[index];
  if (!layer) throw new Error(`the pad has ${layers.length} layers, so no layer ${index + 1}`);

  const dictation = rowsOf(layers[0])[3]?.[0] ?? 'KC_NONE';
  const keymap = [...KEYS, [dictation, ESCAPE, ENTER]];
  const before = JSON.stringify(layer);

  const wanted = keymap.flat();
  const replaces = rowsOf(layer)
    .flat()
    .filter((key, i) => key !== 'KC_NONE' && key !== wanted[i]);

  layer.name = LAYER_NAME;
  layer.layout = { ...layer.layout, keymap, encoders: ENCODERS, joystick: JOYSTICK };

  return { json: JSON.stringify(doc), changed: JSON.stringify(layer) !== before, replaces };
}

/** The same settings, whatever order or spacing the pad stored them in. */
export function sameKeymap(a: string, b: string): boolean {
  return canonical(JSON.parse(a)) === canonical(JSON.parse(b));
}

function canonical(v: unknown): string {
  return JSON.stringify(v, (_key, value: unknown) =>
    isRecord(value)
      ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1)))
      : value,
  );
}

function activeLayers(doc: unknown): Layer[] {
  if (!isRecord(doc)) throw new Error('keymap.json is not an object');
  const profiles = asArray(doc.profiles).filter(isRecord);
  const profile = profiles.find((p) => p.id === doc.activeProfileId) ?? profiles[0];
  const layers = asArray(profile?.layers).filter(
    (l): l is Layer => isRecord(l) && isRecord(l.layout),
  );
  if (layers.length === 0) throw new Error('keymap.json has no layers');
  return layers;
}

function rowsOf(layer: Layer | undefined): string[][] {
  return asArray(layer?.layout.keymap).map((row) =>
    asArray(row).filter((key): key is string => typeof key === 'string'),
  );
}
