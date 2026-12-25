import { describe, expect, it } from 'vitest';
import { UI_ERROR_LIMITS } from '../../../../src/types/native.types';
import { createUiErrorHandlers } from '../../../main/ipc/ui-error.ipc';
import { IPC } from '../../../shared/ipc.contract';
import { createFakeLogger } from '../../support/fake-logger';

function setup() {
  const logger = createFakeLogger();
  return { logger, logUiError: createUiErrorHandlers({ logger })[IPC.logUiError] };
}

describe('UI error handler', () => {
  it('logs a report at error level', () => {
    const { logger, logUiError } = setup();

    logUiError({
      source: 'vue',
      message: 'TypeError: boom',
      stack: '    at render (app.js:1:2)',
      info: 'render function in <HomeView>',
      route: '/settings',
    });
    logUiError({ source: 'window-error', message: 'Script error.' });

    expect(logger.error).toHaveBeenNthCalledWith(
      1,
      'UI error (vue, render function in <HomeView>, at /settings): TypeError: boom\n    at render (app.js:1:2)',
    );
    expect(logger.error).toHaveBeenNthCalledWith(2, 'UI error (window-error): Script error.');
  });

  it.each([
    ['nothing', undefined],
    ['an unknown source', { source: 'nope', message: 'x' }],
    ['a missing message', { source: 'vue' }],
    ['unknown keys', { source: 'vue', message: 'x', body: 'secret' }],
    ['an oversized field', { source: 'vue', message: 'x'.repeat(UI_ERROR_LIMITS.message + 1) }],
  ])('rejects %s without logging it', (_case, report) => {
    const { logger, logUiError } = setup();

    expect(() => logUiError(report)).toThrow();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
