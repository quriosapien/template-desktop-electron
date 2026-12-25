import { z } from 'zod';
import { UI_ERROR_LIMITS, type UiErrorReport } from '../../../src/types/native.types';
import { IPC } from '../../shared/ipc.contract';
import type { Logger } from '../utils/logger.util';

/** `.strict()`: nothing but these fields may reach the log file. */
const uiErrorSchema = z
  .object({
    source: z.enum(['window-error', 'unhandled-rejection', 'vue']),
    message: z.string().max(UI_ERROR_LIMITS.message),
    stack: z.string().max(UI_ERROR_LIMITS.stack).optional(),
    info: z.string().max(UI_ERROR_LIMITS.info).optional(),
    route: z.string().max(UI_ERROR_LIMITS.route).optional(),
  })
  .strict() satisfies z.ZodType<UiErrorReport>;

export function createUiErrorHandlers(deps: { logger: Pick<Logger, 'error'> }) {
  return {
    [IPC.logUiError]: (report: unknown): void => {
      const { source, message, stack, info, route } = uiErrorSchema.parse(report);
      const context = [source, info, route && `at ${route}`].filter(Boolean).join(', ');
      deps.logger.error(`UI error (${context}): ${message}${stack ? `\n${stack}` : ''}`);
    },
  };
}
