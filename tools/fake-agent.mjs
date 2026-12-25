// A stand-in agent for tools/e2e.mjs: reports whatever state its control file
// names (OSC 7501, as real agents do) and records every byte typed at it.
import { appendFileSync, readFileSync } from 'node:fs';

const control = process.argv[2];
let last = '';
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on('data', (bytes) => appendFileSync(`${control}.typed`, bytes.toString('hex')));

const read = () => {
  let state;
  try {
    state = readFileSync(control, 'utf8').trim();
  } catch {
    return;
  }
  if (!state || state === last) return;
  last = state;
  if (state === 'exit') {
    // The app leaves a shell behind, so an agent has to say it has gone.
    process.stdout.write('\x1b]7501;state=clear\x1b\\', () => process.exit(0));
    return;
  }
  process.stdout.write(`\x1b]7501;state=${state}:app=pad-test\x1b\\state ${state}\r\n`);
};
read();
setInterval(read, 25);
