import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { logProcessCrashes } from '../../../main/utils/crash-log.util';
import { createFakeLogger } from '../../support/fake-logger';

function setup() {
  const app = new EventEmitter();
  const logger = createFakeLogger();
  logProcessCrashes({ app: app as never, logger });
  return { app, logger };
}

describe('logProcessCrashes', () => {
  it('logs a crashed renderer with its reason and exit code', () => {
    const { app, logger } = setup();

    app.emit('render-process-gone', {}, {}, { reason: 'crashed', exitCode: 5 });

    expect(logger.error).toHaveBeenCalledWith('Renderer process gone: reason=crashed exitCode=5');
  });

  it('logs a crashed child process, named when Electron names it', () => {
    const { app, logger } = setup();

    app.emit('child-process-gone', {}, { type: 'GPU', reason: 'killed', exitCode: 9 });
    app.emit(
      'child-process-gone',
      {},
      { type: 'Utility', name: 'Network Service', reason: 'oom', exitCode: 1 },
    );

    expect(logger.error).toHaveBeenNthCalledWith(1, 'GPU process gone: reason=killed exitCode=9');
    expect(logger.error).toHaveBeenNthCalledWith(
      2,
      'Utility (Network Service) process gone: reason=oom exitCode=1',
    );
  });

  it('does not report a clean exit as an error', () => {
    const { app, logger } = setup();

    app.emit('child-process-gone', {}, { type: 'Utility', reason: 'clean-exit', exitCode: 0 });

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalled();
  });
});
