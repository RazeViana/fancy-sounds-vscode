import * as assert from 'assert';
import { nullLogger } from '../../src/log';

describe('smoke', () => {
  it('test harness compiles and runs', () => {
    nullLogger.info('hello');
    assert.strictEqual(1 + 1, 2);
  });
});
