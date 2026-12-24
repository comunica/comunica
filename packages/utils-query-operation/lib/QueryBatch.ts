import type { IQueryBatchEntry } from '@comunica/types';

/**
 * A batch of queries to the same source, with an entry for each query.
 * The queries are sent once each entry is filled with a query or released.
 */
export class QueryBatch<Q, A> {
  private readonly queries: IPendingQuery<Q, A>[] = [];
  private send: ((queries: Q[]) => Promise<A[]>) | undefined;
  private openEntries = 0;

  /**
   * Create an entry of the batch, to pass in the context of a query.
   * It must be released once that query is answered, in case it was not filled.
   * All entries must be created before any of them is filled or released.
   * @return The entry.
   */
  public createEntry(): IQueryBatchEntry<Q, A> {
    this.openEntries++;
    let open = true;
    const close = (): boolean => {
      const wasOpen = open;
      open = false;
      return wasOpen;
    };
    return {
      fill: async(query, send) => {
        // An entry holds a single query, so any further one is sent on its own
        if (!close()) {
          return (await send([ query ]))[0];
        }
        return new Promise<A>((resolve, reject) => {
          this.queries.push({ query, resolve, reject });
          this.send ??= send;
          this.closeEntry();
        });
      },
      release: () => {
        if (close()) {
          this.closeEntry();
        }
      },
    };
  }

  protected closeEntry(): void {
    if (--this.openEntries === 0 && this.send) {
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

interface IPendingQuery<Q, A> {
  query: Q;
  resolve: (answer: A) => void;
  reject: (error: unknown) => void;
}
