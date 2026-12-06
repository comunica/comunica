import { performance } from 'node:perf_hooks';
import { StoppedQueryMonitor } from '../lib/StoppedQueryMonitor';

describe('StoppedQueryMonitor', () => {
  let idle: number;
  let active: number;
  let restart: jest.Mock;
  let monitor: StoppedQueryMonitor;

  // Spend the next check interval, of which the given time is busy
  function spend(busy: number): void {
    active += busy;
    idle += StoppedQueryMonitor.CHECK_INTERVAL - busy;
    jest.advanceTimersByTime(StoppedQueryMonitor.CHECK_INTERVAL);
  }

  beforeEach(() => {
    jest.useFakeTimers();
    idle = 0;
    active = 0;
    jest.spyOn(performance, 'eventLoopUtilization').mockImplementation(<any> ((current: any, last: any) => {
      if (current) {
        const deltaIdle = current.idle - last.idle;
        const deltaActive = current.active - last.active;
        return { idle: deltaIdle, active: deltaActive, utilization: deltaActive / (deltaIdle + deltaActive) };
      }
      return { idle, active, utilization: active / (idle + active) };
    }));
    restart = jest.fn();
    monitor = new StoppedQueryMonitor(3_000, restart);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('should not check if no query was stopped', () => {
    expect(jest.getTimerCount()).toBe(0);
  });

  it('should not check if the timeout is 0', () => {
    monitor = new StoppedQueryMonitor(0, restart);
    monitor.queryStopped();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('should restart once the worker was busy without requests for the timeout', () => {
    monitor.queryStopped();
    spend(1_000);
    spend(950);
    expect(restart).not.toHaveBeenCalled();
    spend(1_000);
    expect(restart).toHaveBeenCalledWith(3_000);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('should stop checking once the worker is not busy', () => {
    monitor.queryStopped();
    spend(1_000);
    spend(800);
    expect(jest.getTimerCount()).toBe(0);
    spend(1_000);
    spend(1_000);
    expect(restart).not.toHaveBeenCalled();
  });

  it('should not count the time during which requests are open', () => {
    monitor.queryStopped();
    monitor.requestStarted();
    for (let i = 0; i < 5; i++) {
      spend(1_000);
    }
    monitor.requestEnded();
    spend(1_000);
    spend(1_000);
    expect(restart).not.toHaveBeenCalled();
    spend(1_000);
    expect(restart).toHaveBeenCalledWith(3_000);
  });

  it('should not count an interval in which a request started and ended', () => {
    monitor.queryStopped();
    spend(1_000);
    monitor.requestStarted();
    monitor.requestEnded();
    spend(1_000);
    spend(1_000);
    expect(restart).not.toHaveBeenCalled();
    spend(1_000);
    expect(restart).toHaveBeenCalledWith(3_000);
  });

  it('should keep the busy time when another query is stopped', () => {
    monitor.queryStopped();
    spend(1_000);
    spend(1_000);
    monitor.queryStopped();
    expect(jest.getTimerCount()).toBe(1);
    spend(1_000);
    expect(restart).toHaveBeenCalledWith(3_000);
  });

  it('should check again from the start when a query is stopped after it stopped checking', () => {
    monitor.queryStopped();
    spend(1_000);
    spend(1_000);
    spend(0);
    monitor.queryStopped();
    spend(1_000);
    spend(1_000);
    expect(restart).not.toHaveBeenCalled();
    spend(1_000);
    expect(restart).toHaveBeenCalledWith(3_000);
  });
});
