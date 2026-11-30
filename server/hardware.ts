import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { hardwareKeys, readHardwareKey } from '../src/hardware';
import { createPreviewHardware } from '../src/preview-source';

const prefix = 'inspector-device:';

export const hardwareLua = hardwareKeys.map((key) =>
  `hl.bind("${key}", hl.dsp.event("${prefix}${key}"), { locked = true })`).join('\n') + '\n';

export function createHardware() {
  const hardware = createPreviewHardware();
  let events: ReturnType<typeof createConnection> | undefined;

  return {
    ...hardware,
    async attach(path: string, onExit: () => void) {
      const connection = createConnection(path);
      events = connection;
      const lines = createInterface({ input: connection });
      await new Promise<void>((resolve, reject) => {
        connection.once('connect', () => {
          connection.once('close', () => {
            if (events === connection) onExit();
          });
          resolve();
        });
        lines.on('error', reject);
      });
      lines.on('line', (line) => {
        const marker = 'custom>>' + prefix;
        if (events !== connection || !line.startsWith(marker)) return;
        const key = readHardwareKey(line.slice(marker.length));
        if (!key) return;
        hardware.applyKey(key);
      });
    },
    detach() {
      const connection = events;
      events = undefined;
      connection?.destroy();
    },
  };
}
