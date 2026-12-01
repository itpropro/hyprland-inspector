import { expect, test } from 'bun:test';
import { bootSnapshotKey, extractKernelHash } from '../src/vm-snapshot';

test('derives distinct OPFS snapshot cache keys per image, kernel, CPU count, and memory size', () => {
  const erofs = '5d67d96dffe9b53a66c5ad1ee4282ac4a0726f4ec7190f41e3e7035f3d8b21b8';
  const smp = 'kernel-smp-0d6b0155b017d66eaf90ea85a71e16683983ff760146b8e4aaa4476202b6dfd5.wasm.gz';
  const up = 'kernel-up-df37dde3bab0df528f62f5a080e41150868a056a308c36e5a618fdf1e0c8bb3c.wasm.gz';

  expect(extractKernelHash(smp)).toBe('0d6b0155b017d66e');
  expect(extractKernelHash(up)).toBe('df37dde3bab0df52');

  const k1 = bootSnapshotKey(erofs, smp, 2, 768);
  const k2 = bootSnapshotKey(erofs, up, 1, 768);
  const k3 = bootSnapshotKey(erofs, smp, 2, 512);
  const k4 = bootSnapshotKey('ffffffffffffffff0000000000000000', smp, 2, 768);

  expect(k1).toBe('v1-5d67d96dffe9b53a-0d6b0155b017d66e-2c-768m.snap.gz');
  expect(new Set([k1, k2, k3, k4]).size).toBe(4);
});
