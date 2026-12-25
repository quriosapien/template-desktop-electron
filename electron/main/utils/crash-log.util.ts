import type { App } from 'electron';
import type { Logger } from './logger.util';

/**
 * Logs renderer and child processes (GPU, utility…) that die. It only
 * observes: Electron's own handling of the crash is unchanged.
 */
export function logProcessCrashes(deps: { app: Pick<App, 'on'>; logger: Logger }): void {
  const logGone = (process: string, details: { reason: string; exitCode: number }) =>
    deps.logger[details.reason === 'clean-exit' ? 'info' : 'error'](
      `${process} process gone: reason=${details.reason} exitCode=${details.exitCode}`,
    );

  deps.app.on('render-process-gone', (_event, _contents, details) => logGone('Renderer', details));
  deps.app.on('child-process-gone', (_event, details) =>
    logGone(details.name ? `${details.type} (${details.name})` : details.type, details),
  );
}
