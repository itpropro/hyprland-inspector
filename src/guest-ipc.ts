import type { KernelHandle, Subprocess, VsockConnection, VsockListener } from 'unkernel/web';
import { utf8Bytes } from './appearance';

async function acceptOne(listener: VsockListener, timeoutMs: number): Promise<VsockConnection> {
  const timer = setTimeout(() => listener.close(), timeoutMs);
  try {
    const conn = await listener.accept();
    if (!conn) throw new Error('Guest IPC connection timed out.');
    return conn;
  } finally {
    clearTimeout(timer);
    listener.close();
  }
}

export async function startEventBridge(
  vm: KernelHandle,
  port: number,
  fifoPath: string,
  env: Record<string, string>,
  onChunk: (chunk: Uint8Array) => Promise<void>,
) {
  if (!vm.vsock) throw new Error('Guest vsock is unavailable.');
  const listener = vm.vsock.listen(port);
  const proc = await vm.spawn('/usr/local/bin/inspector-ipc', ['events', String(port), fifoPath], {
    pty: false,
    env,
    timeout: 15_000,
  });
  void proc.stdin.close().catch(() => {});
  void proc.stdout.cancel().catch(() => {});
  void proc.stderr.cancel().catch(() => {});

  let conn: VsockConnection | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    listener.close();
    void reader?.cancel().catch(() => {});
    conn?.close();
    void proc.close().catch(() => {});
  };

  try {
    conn = await acceptOne(listener, 15_000);
  } catch (error) {
    stop();
    throw error;
  }

  const streamReader = conn.readable.getReader();
  reader = streamReader;
  void (async () => {
    try {
      while (!stopped) {
        const next = await streamReader.read();
        if (next.done) break;
        await onChunk(next.value);
      }
    } catch {
      // Stream closed during teardown.
    } finally {
      streamReader.releaseLock();
      reader = undefined;
    }
  })();

  return { stop };
}

export interface HyprBridge {
  readonly signature: string;
  readonly socket: string;
  request(command: string, timeoutMs?: number): Promise<string>;
  waitForWindow(appId: string, timeoutMs?: number): Promise<boolean>;
  stop(): void;
}

export async function startHyprBridge(
  vm: KernelHandle,
  port: number,
  xdg: string,
  env: Record<string, string>,
  onExit: () => void,
): Promise<HyprBridge> {
  if (!vm.vsock) throw new Error('Guest vsock is unavailable.');
  const listener = vm.vsock.listen(port);
  const proc: Subprocess = await vm.spawn('/usr/local/bin/inspector-ipc', ['hypr', String(port), xdg], {
    pty: false,
    env,
    timeout: 30_000,
  });
  void proc.stdin.close().catch(() => {});
  void proc.stdout.cancel().catch(() => {});
  void proc.stderr.cancel().catch(() => {});

  let conn: VsockConnection | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
  let stopped = false;
  let nextId = 1;
  const pending = new Map<number, { resolve: (text: string) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const windowWaiters = new Map<string, Set<() => void>>();
  const ready = Promise.withResolvers<{ signature: string; socket: string }>();
  const decoder = new TextDecoder();
  let socket2Line = '';

  const failAll = (reason: string) => {
    ready.reject(new Error(reason));
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error(reason));
    }
    pending.clear();
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    listener.close();
    failAll('Hyprland IPC closed.');
    void reader?.cancel().catch(() => {});
    void writer?.close().catch(() => {});
    conn?.close();
    void proc.close().catch(() => {});
  };

  try {
    conn = await acceptOne(listener, 15_000);
  } catch (error) {
    stop();
    throw error;
  }

  const streamReader = conn.readable.getReader();
  const streamWriter = conn.writable.getWriter();
  reader = streamReader;
  writer = streamWriter;

  let buf = new Uint8Array(0);
  const append = (chunk: Uint8Array) => {
    const merged = new Uint8Array(buf.length + chunk.length);
    merged.set(buf);
    merged.set(chunk, buf.length);
    buf = merged;
  };

  const handleSocket2 = (text: string) => {
    const lines = (socket2Line + text).split('\n');
    socket2Line = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('openwindow>>')) continue;
      // Format: openwindow>>ADDRESS,WORKSPACE,CLASS,TITLE
      const parts = line.slice('openwindow>>'.length).split(',');
      const cls = parts[2];
      if (!cls) continue;
      const listeners = windowWaiters.get(cls);
      if (listeners) {
        windowWaiters.delete(cls);
        for (const notify of listeners) notify();
      }
    }
  };

  const pump = () => {
    while (buf.length >= 5) {
      const type = buf[0]!;
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      if (type === 82 || type === 70) { // 'R' or 'F'
        if (buf.length < 9) return;
        const id = view.getUint32(1, true);
        const len = view.getUint32(5, true);
        if (buf.length < 9 + len) return;
        const payload = buf.subarray(9, 9 + len);
        buf = buf.subarray(9 + len);
        const waiter = pending.get(id);
        if (waiter) {
          pending.delete(id);
          clearTimeout(waiter.timer);
          if (type === 82) waiter.resolve(decoder.decode(payload).trim());
          else waiter.reject(new Error('Could not reach Hyprland IPC socket.'));
        }
      } else {
        const len = view.getUint32(1, true);
        if (buf.length < 5 + len) return;
        const payload = buf.subarray(5, 5 + len);
        buf = buf.subarray(5 + len);
        if (type === 73) { // 'I'
          const [signature = '', socket = ''] = decoder.decode(payload).split('\t');
          if (signature && socket) ready.resolve({ signature, socket });
          else ready.reject(new Error('Invalid Hyprland ready banner.'));
        } else if (type === 69) { // 'E'
          handleSocket2(decoder.decode(payload));
        } else if (type === 88) { // 'X'
          if (!stopped) onExit();
          stop();
          return;
        }
      }
    }
  };

  void (async () => {
    try {
      while (!stopped) {
        const next = await streamReader.read();
        if (next.done) break;
        append(next.value);
        pump();
      }
    } catch {
      // Closed during teardown.
    } finally {
      streamReader.releaseLock();
      reader = undefined;
      if (!stopped) failAll('Hyprland IPC disconnected.');
    }
  })();

  const readyTimeout = setTimeout(() => ready.reject(new Error('Hyprland could not start in the browser guest.')), 30_000);
  let info: { signature: string; socket: string };
  try {
    info = await ready.promise;
  } catch (error) {
    stop();
    throw error;
  } finally {
    clearTimeout(readyTimeout);
  }

  let writeChain = Promise.resolve();
  const request = (command: string, timeoutMs = 10_000): Promise<string> => {
    if (stopped) return Promise.reject(new Error('Hyprland IPC is closed.'));
    const id = nextId++;
    const payload = utf8Bytes(command);
    const frame = new Uint8Array(8 + payload.length);
    const view = new DataView(frame.buffer);
    view.setUint32(0, id, true);
    view.setUint32(4, payload.length, true);
    frame.set(payload, 8);
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Hyprland IPC timed out.'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      writeChain = writeChain.then(() => streamWriter.write(frame)).catch(err => {
        if (pending.delete(id)) {
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error('Failed to write Hyprland IPC request.'));
        }
      });
    });
  };

  const waitForWindow = async (appId: string, timeoutMs = 8000): Promise<boolean> => {
    const waiter = Promise.withResolvers<boolean>();
    const notify = () => waiter.resolve(true);
    const set = windowWaiters.get(appId) ?? new Set<() => void>();
    set.add(notify);
    windowWaiters.set(appId, set);
    const timer = setTimeout(() => waiter.resolve(false), timeoutMs);
    try {
      // Check once in case the window mapped before the listener registered.
      const clients = await request('j/clients').then(text => JSON.parse(text) as unknown, () => []);
      if (Array.isArray(clients) && clients.some(c => typeof c === 'object' && c !== null
        && 'class' in c && c.class === appId && 'mapped' in c && c.mapped === true)) {
        return true;
      }
      return await waiter.promise;
    } finally {
      clearTimeout(timer);
      set.delete(notify);
      if (set.size === 0) windowWaiters.delete(appId);
    }
  };

  return {
    signature: info.signature,
    socket: info.socket,
    request,
    waitForWindow,
    stop,
  };
}
