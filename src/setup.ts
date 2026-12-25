import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { nodeHid } from './hardware/device.js';
import { PadFiles } from './hardware/pad-files.js';
import { sameKeymap, withHerdrLayer } from './keymap.js';
import { reason } from './log.js';

const BACKUPS = join(homedir(), '.local', 'state', 'herdr-micro', 'keymap-backups');
const FILE = 'keymap.json';
const USAGE = `Put the Herdr layer on the pad. Shows what would change unless --write is given.

  node dist/setup.js [--layer 2] [--write] [--force]
  node dist/setup.js --restore <backup.json> --write

  --layer N   which layer to use, 1 to 3 (default 2)
  --write     change the pad; the current settings are backed up first
  --force     replace a layer that already has keys on it
  --restore   put a backup back
Close the Work Louder Input app first.`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      layer: { type: 'string', default: '2' },
      write: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      restore: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return console.log(USAGE);

  const pad = PadFiles.open(nodeHid);
  try {
    const current = await pad.read(FILE);
    let next: string;

    if (values.restore) {
      next = await readFile(values.restore, 'utf8');
      if (sameKeymap(current, next)) return console.log('The pad already has these settings.');
      console.log(`Restore ${values.restore}`);
    } else {
      const layer = Number(values.layer);
      const change = withHerdrLayer(current, layer - 1);
      if (!change.changed) return console.log(`Layer ${layer} is already set up.`);
      next = change.json;
      console.log(`Layer ${layer} becomes the Herdr layer. Other layers stay as they are.`);
      if (change.replaces.length > 0) {
        console.log(`It has keys on it that would be lost: ${change.replaces.join(', ')}`);
        if (!values.force) throw new Error('not replacing them without --force');
      }
    }

    if (!values.write) return console.log('Nothing written. Add --write to do it.');

    await mkdir(BACKUPS, { recursive: true });
    const backup = join(BACKUPS, `keymap-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await writeFile(backup, current, { encoding: 'utf8', flag: 'wx' });
    console.log(`Backup: ${backup}`);

    await pad.write(FILE, next);
    if (!sameKeymap(await pad.read(FILE), next)) {
      throw new Error(`the pad holds something else; run setup --restore "${backup}" --write`);
    }
    console.log('Written and read back correctly.');
  } finally {
    pad.close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(reason(error));
    process.exit(1);
  },
);
