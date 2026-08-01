import * as assert from 'assert';
import { baseVolumeDb, interfaceAdjustmentDb, multiplierDb, dbToLinear } from '../../src/volume';

const close = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

describe('volume math (ported from plugin.gd)', () => {
  it('baseVolumeDb maps 0..100% to -80..0 dB linearly', () => {
    close(baseVolumeDb(0), -80);
    close(baseVolumeDb(50), -40);
    close(baseVolumeDb(100), 0);
  });
  it('interfaceAdjustmentDb: 100% = 0 dB, 200% = +6.02 dB, 50% = -6.02 dB, <=0 = -80', () => {
    close(interfaceAdjustmentDb(100), 0);
    close(interfaceAdjustmentDb(200), 20 * Math.log10(2), 1e-9);
    close(interfaceAdjustmentDb(50), -20 * Math.log10(2), 1e-9);
    close(interfaceAdjustmentDb(0), -80);
  });
  it('multiplierDb: 1.0 = 0 dB, 0.7 ≈ -3.098 dB', () => {
    close(multiplierDb(1), 0);
    close(multiplierDb(0.7), 20 * Math.log10(0.7), 1e-9);
  });
  it('dbToLinear: 0 dB = 1, -20 dB = 0.1, -80 dB ≈ 0.0001', () => {
    close(dbToLinear(0), 1);
    close(dbToLinear(-20), 0.1, 1e-9);
    close(dbToLinear(-80), 0.0001, 1e-9);
  });
});
