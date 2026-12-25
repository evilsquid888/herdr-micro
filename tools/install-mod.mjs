// Copy the cheat sheet into the Herdr app. Running it again updates it.
import { cpSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = process.env.HERDR_APP_HOME ?? join(homedir(), '.config', 'herdr-app');
const to = join(app, 'mods', 'creator-micro');
cpSync(fileURLToPath(new URL('../mod/creator-micro', import.meta.url)), to, { recursive: true });
console.log(`Installed ${to}`);
