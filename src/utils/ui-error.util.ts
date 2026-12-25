import type { App } from 'vue';
import { nativeApi } from '@/api/native.api';
import { UI_ERROR_LIMITS, type UiErrorReport, type UiErrorSource } from '@/types/native.types';

const WINDOW_MS = 60_000;
const MAX_REPORTS_PER_WINDOW = 10;

function clip(text: string, max: number): string {
  const clipped = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  // Lone surrogates (half an emoji, e.g. cut above) are invalid JSON to the Rust shell.
  return clipped.replace(/\p{Surrogate}/gu, '\uFFFD');
}

/** Only the message and stack: other properties (HttpError#body…) may hold user data. */
function describeError(caught: unknown): { message: string; stack?: string } {
  if (caught instanceof Error) {
    const message = String(caught);
    // V8 stacks start with the message, WebKit's don't: send it once either way.
    const stack = caught.stack?.startsWith(message)
      ? caught.stack.slice(message.length).replace(/^\n/, '')
      : caught.stack;
    return stack ? { message, stack } : { message };
  }
  if (typeof caught === 'object' && caught !== null) {
    return { message: `Non-Error object (keys: ${Object.keys(caught).join(', ')})` };
  }
  return { message: String(caught) };
}

function toReport(source: UiErrorSource, caught: unknown, info?: string): UiErrorReport {
  const { message, stack } = describeError(caught);
  // Hash routing (see router/index.ts). The query is dropped: it may hold user data.
  const route = window.location.hash.slice(1).split('?')[0];
  return {
    source,
    message: clip(message, UI_ERROR_LIMITS.message),
    ...(stack && { stack: clip(stack, UI_ERROR_LIMITS.stack) }),
    ...(info && { info: clip(info, UI_ERROR_LIMITS.info) }),
    ...(route && { route: clip(route, UI_ERROR_LIMITS.route) }),
  };
}

function reportFailure(failure: unknown): void {
  // biome-ignore lint/suspicious/noConsole: the last resort when the shell's log is unreachable.
  console.error('Could not write a UI error to the app log:', failure);
}

/**
 * Forwards errors to the shell's log. Never throws, or a broken bridge would
 * loop through the very handlers that call it. A render loop can't flood the
 * log: each distinct error is sent once a minute, ten distinct ones at most.
 */
export function createUiErrorReporter(send: (report: UiErrorReport) => Promise<void>) {
  const sent = new Set<string>();
  let windowEndsAt = 0;

  return (source: UiErrorSource, caught: unknown, info?: string): void => {
    try {
      const report = toReport(source, caught, info);
      if (Date.now() >= windowEndsAt) {
        sent.clear();
        windowEndsAt = Date.now() + WINDOW_MS;
      }
      const key = `${report.message}\n${report.stack}`;
      if (sent.has(key) || sent.size >= MAX_REPORTS_PER_WINDOW) {
        return;
      }
      sent.add(key);
      send(report).catch(reportFailure);
    } catch (failure) {
      reportFailure(failure);
    }
  };
}

/** Call before mounting, so errors during startup are captured too. */
export function installUiErrorLogging(app: App): void {
  const report = createUiErrorReporter((uiError) => nativeApi.log.uiError(uiError));

  window.addEventListener('error', (event) => report('window-error', event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) =>
    report('unhandled-rejection', event.reason),
  );
  app.config.errorHandler = (error, instance, info) => {
    // biome-ignore lint/suspicious/noConsole: setting errorHandler turns off Vue's own console output.
    console.error(error);
    const component = instance?.$options.name ?? instance?.$options.__name;
    report('vue', error, component ? `${info} in <${component}>` : info);
  };
}
