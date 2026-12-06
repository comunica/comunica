import type { IActionContext } from '@comunica/types';

/**
 * Can modify a fetch init object.
 */
export interface IFetchInitPreprocessor {
  handle: (init: RequestInit, context: IActionContext) => Promise<RequestInit>;
  /**
   * A fetch function to use instead of the global one.
   */
  fetch?: typeof fetch;
}
