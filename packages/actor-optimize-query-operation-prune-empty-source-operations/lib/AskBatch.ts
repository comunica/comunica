import type { IAskBatch, IAskBatchQuery } from '@comunica/types';

/**
 * A batch of the ASK queries of checks against the same source.
 * Each check may add one ASK query to the batch, or be answered without it.
 * The queries are sent once each check has added its query or was answered.
 */
export class AskBatch {
  private readonly queries: IPendingAskQuery[] = [];
  private send: ((queries: IAskBatchQuery[]) => Promise<boolean[]>) | undefined;
  private pendingChecks = 0;

  /**
   * Create a check of the batch, which must be marked as done once it is answered.
   * All checks must be created before any of them is answered.
   * @return The batch to pass to the ASK query of the check, and the function to mark the check as done.
   */
  public createCheck(): IAskBatchCheck {
    this.pendingChecks++;
    let pending = true;
    const complete = (): boolean => {
      const wasPending = pending;
      pending = false;
      return wasPending;
    };
    return {
      batch: {
        add: async(query, send) => {
          // A check adds a single query, so any further one is sent on its own
          if (!complete()) {
            return (await send([ query ]))[0];
          }
          return new Promise<boolean>((resolve, reject) => {
            this.queries.push({ query, resolve, reject });
            this.send ??= send;
            this.completeCheck();
          });
        },
      },
      done: () => {
        if (complete()) {
          this.completeCheck();
        }
      },
    };
  }

  protected completeCheck(): void {
    if (--this.pendingChecks === 0 && this.send) {
      const queries = this.queries;
      this.send(queries.map(({ query }) => query)).then(
        (answers) => {
          for (const [ index, { resolve }] of queries.entries()) {
            resolve(answers[index]);
          }
        },
        (error: unknown) => {
          for (const { reject } of queries) {
            reject(error);
          }
        },
      );
    }
  }
}

export interface IAskBatchCheck {
  /**
   * The batch to pass in the context of the ASK query of the check.
   */
  batch: IAskBatch;
  /**
   * Mark the check as answered.
   */
  done: () => void;
}

interface IPendingAskQuery {
  query: IAskBatchQuery;
  resolve: (answer: boolean) => void;
  reject: (error: unknown) => void;
}
