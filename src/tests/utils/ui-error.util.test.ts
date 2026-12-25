import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent } from 'vue';
import { fakeNative } from '@/tests/support/fake-native';
import { UI_ERROR_LIMITS, type UiErrorReport } from '@/types/native.types';
import { createUiErrorReporter, installUiErrorLogging } from '@/utils/ui-error.util';

function setup(send = vi.fn(async (_report: UiErrorReport) => {})) {
  return { send, report: createUiErrorReporter(send) };
}

describe('createUiErrorReporter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.location.hash = '';
  });

  it('serialises an Error with its source, info and route', () => {
    window.location.hash = '#/login?redirect=/secret';
    const { send, report } = setup();

    report('vue', new TypeError('boom'), 'setup function');

    expect(send).toHaveBeenCalledWith({
      source: 'vue',
      message: 'TypeError: boom',
      stack: expect.stringContaining('ui-error.util.test'),
      info: 'setup function',
      route: '/login', // the query may carry user data
    });
  });

  it('keeps the stack free of the message V8 repeats in it', () => {
    const { send, report } = setup();

    report('window-error', new Error('boom'));

    expect(send.mock.calls[0]?.[0].stack).toMatch(/^\s+at /);
  });

  it('describes rejected non-Error values without their contents', () => {
    const { send, report } = setup();

    report('unhandled-rejection', 'plain string');
    report('unhandled-rejection', undefined);
    report('unhandled-rejection', { accessToken: 'secret-token' });

    expect(send.mock.calls.map(([sent]) => sent.message)).toEqual([
      'plain string',
      'undefined',
      'Non-Error object (keys: accessToken)',
    ]);
  });

  it('never forwards extra Error properties such as a response body', () => {
    const { send, report } = setup();

    report('window-error', Object.assign(new Error('HTTP 500'), { body: 'secret-body' }));

    expect(JSON.stringify(send.mock.calls)).not.toContain('secret-body');
  });

  it('truncates every long field to its limit, without splitting an emoji', () => {
    const { send, report } = setup();
    const error = new Error('😀'.repeat(UI_ERROR_LIMITS.message));
    error.stack = 's'.repeat(UI_ERROR_LIMITS.stack * 2);

    report('vue', error, 'i'.repeat(UI_ERROR_LIMITS.info * 2));

    const sent = send.mock.calls[0]?.[0];
    expect(sent?.message).toHaveLength(UI_ERROR_LIMITS.message);
    expect(sent?.message).not.toMatch(/\p{Surrogate}/u);
    expect(sent?.stack).toHaveLength(UI_ERROR_LIMITS.stack);
    expect(sent?.info).toHaveLength(UI_ERROR_LIMITS.info);
  });

  it('sends a repeated error once a minute', () => {
    const { send, report } = setup();
    const error = new Error('render loop');

    for (let i = 0; i < 100; i += 1) report('vue', error);
    expect(send).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    report('vue', error);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('caps distinct errors at ten a minute', () => {
    const { send, report } = setup();

    for (let i = 0; i < 100; i += 1) report('vue', new Error(`distinct ${i}`));

    expect(send).toHaveBeenCalledTimes(10);
  });

  it('falls back to console.error when forwarding fails, and never throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rejecting = setup(vi.fn(() => Promise.reject(new Error('IPC down'))));
    const throwing = setup(
      vi.fn(() => {
        throw new Error('no bridge');
      }),
    );
    const hostile = Object.defineProperty(new Error('x'), 'message', {
      get: () => {
        throw new Error('hostile getter');
      },
    });

    expect(() => rejecting.report('vue', new Error('a'))).not.toThrow();
    expect(() => throwing.report('vue', new Error('b'))).not.toThrow();
    expect(() => throwing.report('vue', hostile)).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);

    expect(consoleError).toHaveBeenCalledTimes(3);
  });
});

describe('installUiErrorLogging', () => {
  const app = createApp({});
  installUiErrorLogging(app);

  const reported = () => fakeNative.control.uiErrors;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forwards uncaught window errors', () => {
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('uncaught') }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));

    expect(reported()).toMatchObject([
      { source: 'window-error', message: 'Error: uncaught' },
      { source: 'window-error', message: 'Script error.' },
    ]);
  });

  it('forwards unhandled promise rejections', () => {
    // jsdom has no PromiseRejectionEvent.
    window.dispatchEvent(
      Object.assign(new Event('unhandledrejection'), { reason: new Error('rejected') }),
    );

    expect(reported()).toMatchObject([
      { source: 'unhandled-rejection', message: 'Error: rejected' },
    ]);
  });

  it('forwards Vue errors with the component, and still prints them to the console', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('render failed');
    const Broken = defineComponent({
      name: 'BrokenView',
      setup() {
        throw failure;
      },
      template: '<p />',
    });

    try {
      mount(Broken, { global: { config: { errorHandler: app.config.errorHandler } } });
    } catch {
      // test-utils rethrows setup errors; the handler has already run.
    }

    expect(reported()).toMatchObject([
      { source: 'vue', message: 'Error: render failed', info: 'setup function in <BrokenView>' },
    ]);
    expect(consoleError).toHaveBeenCalledWith(failure);
  });
});
