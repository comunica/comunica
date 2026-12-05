import type { IAskBatchQuery, IAskBatchSlot } from '@comunica/types';

/**
 * A batch of ASK queries to the same source, with a slot for each query.
 * The queries are sent once each slot is filled with a query or released.
 */
export class AskBatch {
  private readonly queries: IPendingAskQuery[] = [];
  private send: ((queries: IAskBatchQuery[]) => Promise<boolean[]>) | undefined;
  private openSlots = 0;

  /**
   * Create a slot of the batch, to pass in the context of an ASK query.
   * It must be released once that query is answered, in case it was not filled.
   * All slots must be created before any of them is filled or released.
   * @return The slot.
   */
  public createSlot(): IAskBatchSlot {
    this.openSlots++;
    let open = true;
    const close = (): boolean => {
      const wasOpen = open;
      open = false;
      return wasOpen;
    };
    return {
      fill: async(query, send) => {
        // A slot holds a single query, so any further one is sent on its own
        if (!close()) {
          return (await send([ query ]))[0];
        }
        return new Promise<boolean>((resolve, reject) => {
          this.queries.push({ query, resolve, reject });
          this.send ??= send;
          this.closeSlot();
        });
      },
      release: () => {
        if (close()) {
          this.closeSlot();
        }
      },
    };
  }

  protected closeSlot(): void {
    if (--this.openSlots === 0 && this.send) {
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

interface IPendingAskQuery {
  query: IAskBatchQuery;
  resolve: (answer: boolean) => void;
  reject: (error: unknown) => void;
}
