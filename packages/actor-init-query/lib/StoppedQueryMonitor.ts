/* eslint-disable import/no-nodejs-modules */
import type { EventLoopUtilization } from 'node:perf_hooks';
import { performance } from 'node:perf_hooks';

/**
 * Restarts a worker that stays busy without requests after a query was stopped.
 * Stopping a query aborts its HTTP requests and destroys its results, which the operations pass on to their inputs,
 * but work that does not read from these keeps running until it ends.
 */
export class StoppedQueryMonitor {
  /**
   * The event loop utilization from which the worker is considered busy.
   */
  public static readonly BUSY_UTILIZATION = 0.9;
  /**
   * The interval in milliseconds at which the event loop utilization is checked.
   */
  public static readonly CHECK_INTERVAL = 1_000;

  private openRequests = 0;
  private requestedSinceCheck = false;
  private busyTime = 0;
  private lastUtilization: EventLoopUtilization | undefined;
  private interval: NodeJS.Timeout | undefined;

  /**
   * @param timeout The time in milliseconds that the worker may stay busy without requests, or 0 to never restart.
   * @param restart Restarts the worker, given the time in milliseconds that it was busy.
   */
  public constructor(
    public readonly timeout: number,
    private readonly restart: (busyTime: number) => void,
  ) {}

  public requestStarted(): void {
    this.openRequests++;
    this.requestedSinceCheck = true;
  }

  public requestEnded(): void {
    this.openRequests--;
  }

  /**
   * Start checking whether the worker stays busy, if not checking already.
   */
  public queryStopped(): void {
    if (this.timeout > 0 && !this.interval) {
      this.busyTime = 0;
      this.lastUtilization = performance.eventLoopUtilization();
      this.interval = setInterval(() => this.check(), StoppedQueryMonitor.CHECK_INTERVAL);
      this.interval.unref();
    }
  }

  /**
   * Stop checking once the worker is not busy, and restart it once it was busy without requests for the timeout.
   * Time during which requests were open is not counted, as the worker may be busy with these.
   */
  public check(): void {
    const utilization = performance.eventLoopUtilization();
    const delta = performance.eventLoopUtilization(utilization, this.lastUtilization);
    this.lastUtilization = utilization;
    if (delta.utilization < StoppedQueryMonitor.BUSY_UTILIZATION) {
      this.stop();
    } else if (this.openRequests === 0 && !this.requestedSinceCheck) {
      this.busyTime += delta.idle + delta.active;
      if (this.busyTime >= this.timeout) {
        this.stop();
        this.restart(this.busyTime);
      }
    }
    this.requestedSinceCheck = false;
  }

  private stop(): void {
    clearInterval(this.interval);
    this.interval = undefined;
  }
}
/* eslint-enable import/no-nodejs-modules */
