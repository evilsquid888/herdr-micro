import { isRecord } from '../json.js';
import type { HidBackend, HidHandle } from './device.js';
import {
  encodeRpc,
  PRODUCT_ID,
  REPORT_ID,
  RPC_CHANNEL,
  USAGE_PAGE,
  VENDOR_ID,
} from './protocol.js';

/** Flash writes are slow; an unanswered call is a failure, never a success. */
const TIMEOUT_MS = 15_000;

/**
 * The pad's file calls, which need the replies the daemon never reads. Used by
 * `setup` only: the daemon itself does not touch the pad's stored settings.
 */
export class PadFiles {
  private text = '';
  private nextId = 1;
  private waiting: { id: number; settle: (reply: Record<string, unknown>) => void } | null = null;

  private constructor(private readonly handle: HidHandle) {
    handle.on('data', (report) => this.take(report));
    handle.on('error', () => {});
  }

  static open(hid: HidBackend): PadFiles {
    const info = hid
      .list()
      .find(
        (d) => d.vendorId === VENDOR_ID && d.productId === PRODUCT_ID && d.usagePage === USAGE_PAGE,
      );
    if (!info?.path) throw new Error('no Creator Micro 2 found; is it plugged in by USB?');
    return new PadFiles(hid.open(info.path));
  }

  close(): void {
    this.handle.removeAllListeners();
    this.handle.close();
  }

  async read(file: string): Promise<string> {
    const result = await this.call('fs.read', { file });
    if (!isRecord(result) || typeof result.data !== 'string') {
      throw new Error(`the pad did not return ${file}`);
    }
    return result.data;
  }

  async write(file: string, data: string): Promise<void> {
    await this.call('fs.write', { file, data });
  }

  call(method: string, params: unknown, timeoutMs = TIMEOUT_MS): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting = null;
        reject(new Error(`the pad did not answer ${method}`));
      }, timeoutMs);
      this.waiting = {
        id,
        settle: (reply) => {
          clearTimeout(timer);
          this.waiting = null;
          if (reply.error === undefined) return resolve(reply.result);
          reject(new Error(`${method}: ${JSON.stringify(reply.error)}`));
        },
      };
      for (const report of encodeRpc(method, params, id)) this.handle.write([...report]);
    });
  }

  private take(report: Buffer): void {
    if (report[0] !== REPORT_ID || report[1] !== RPC_CHANNEL) return;
    // latin1 keeps one char per byte, so a character split across two reports
    // survives until the whole line is decoded.
    this.text += report.subarray(3, 3 + (report[2] ?? 0)).toString('latin1');

    let end: number;
    while ((end = this.text.indexOf('\n')) >= 0) {
      const line = Buffer.from(this.text.slice(0, end), 'latin1').toString('utf8');
      this.text = this.text.slice(end + 1);
      let reply: unknown;
      try {
        reply = JSON.parse(line);
      } catch {
        continue;
      }
      if (isRecord(reply) && reply.id === this.waiting?.id) this.waiting?.settle(reply);
    }
  }
}
