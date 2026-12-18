import type { IAction, IActorTest, TestResult } from '@comunica/core';
import { ActionContext, Actor, Bus, passTestVoid } from '@comunica/core';
import type { IBusRanked } from '..';
import { MediatorRanked } from '..';

interface IDummyAction extends IAction {
  type: string;
  value?: string;
}

class DummyActor extends Actor<IDummyAction, IActorTest, IDummyAction> {
  public readonly type: string;
  public readonly priority: number;

  public constructor(name: string, type: string, priority: number, bus: DummyBus) {
    super({ name, bus, busFailMessage: 'no actor ranked for the action' });
    this.type = type;
    this.priority = priority;
  }

  public async test(): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IDummyAction): Promise<IDummyAction> {
    return { ...action, value: this.name };
  }
}

/**
 * Ranks the actors for the type of an action by descending priority.
 */
class DummyBus extends Bus<DummyActor, IDummyAction, IActorTest, IDummyAction>
  implements IBusRanked<DummyActor, IDummyAction> {
  public getHighestRanked(action: IDummyAction): DummyActor | undefined {
    if (!action.type) {
      throw new Error('An action needs a type');
    }
    return this.actors
      .filter(actor => actor.type === action.type)
      .sort((left, right) => right.priority - left.priority)[0];
  }
}

describe('MediatorRanked', () => {
  const context = new ActionContext();
  let bus: DummyBus;
  let mediator: MediatorRanked<DummyActor, IDummyAction, IActorTest>;
  let low: DummyActor;
  let high: DummyActor;

  beforeEach(() => {
    bus = new DummyBus({ name: 'bus' });
    mediator = new MediatorRanked({ name: 'mediator', bus });
    high = new DummyActor('high', 'a', 1, bus);
    low = new DummyActor('low', 'a', 0, bus);
  });

  it('should need a bus that ranks its actors', () => {
    expect(() => new MediatorRanked({ name: 'mediator', bus: <any> new Bus({ name: 'plain' }) }))
      .toThrow(new TypeError('Mediator mediator needs a bus that ranks its actors, but got plain'));
  });

  it('should run the actor ranked highest for the action, without testing actors', async() => {
    const testHigh = jest.spyOn(high, 'test');
    const testLow = jest.spyOn(low, 'test');
    await expect(mediator.mediate({ context, type: 'a' })).resolves.toEqual({ context, type: 'a', value: 'high' });
    expect(testHigh).not.toHaveBeenCalled();
    expect(testLow).not.toHaveBeenCalled();
  });

  it('should reject where the bus fails to rank actors', async() => {
    await expect(mediator.mediate({ context, type: '' })).rejects.toThrow('An action needs a type');
  });

  it('should output the action unchanged where no actor is ranked for it', async() => {
    const action = { context, type: 'b' };
    await expect(mediator.mediate(action)).resolves.toBe(action);
  });

  it('should pass a testable mediation as it mediates', async() => {
    expect((await mediator.mediateTestable({ context, type: 'a' })).get())
      .toEqual({ context, type: 'a', value: 'high' });
    const action = { context, type: 'b' };
    expect((await mediator.mediateTestable(action)).get()).toBe(action);
  });

  it('should select the actor ranked highest for the action', async() => {
    expect((await mediator.mediateActor({ context, type: 'a' })).get()).toBe(high);
  });

  it('should fail to select an actor where none is ranked for the action', async() => {
    const result = await mediator.mediateActor({ context, type: 'b' });
    expect(result.isFailed()).toBe(true);
    expect(result.getFailMessage()).toContain('no actor ranked for the action');
    expect(result.getFailMessage()).toContain('No actor is ranked for the action');
  });

  it('should not mediate with test results', () => {
    expect(() => (<any> mediator).mediateWith()).toThrow('Method not supported.');
  });
});
