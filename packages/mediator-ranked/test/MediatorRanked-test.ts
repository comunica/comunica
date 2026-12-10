import type { IAction, IActorTest, TestResult } from '@comunica/core';
import { ActionContext, Actor, Bus } from '@comunica/core';
import type { IBusRanked } from '..';
import { MediatorRanked } from '..';

interface IDummyAction extends IAction {
  rank: number;
  value?: string;
}

class DummyActor extends Actor<IDummyAction, IActorTest, IDummyAction> {
  public constructor(name: string, bus: Bus<DummyActor, IDummyAction, IActorTest, IDummyAction>) {
    super({ name, bus, busFailMessage: 'no actor ranked for the action' });
  }

  public async test(): Promise<TestResult<IActorTest>> {
    throw new Error('A ranked mediator tests no actor');
  }

  public async run(action: IDummyAction): Promise<IDummyAction> {
    return { ...action, value: this.name };
  }
}

class BusRanked extends Bus<DummyActor, IDummyAction, IActorTest, IDummyAction>
  implements IBusRanked<DummyActor, IDummyAction> {
  public getHighestRanked(action: IDummyAction): DummyActor | undefined {
    if (action.rank < 0) {
      throw new Error('negative rank');
    }
    return this.actors[action.rank];
  }
}

describe('MediatorRanked', () => {
  const context = new ActionContext();
  let bus: BusRanked;
  let mediator: MediatorRanked<DummyActor, IDummyAction, IActorTest>;
  let first: DummyActor;

  beforeEach(() => {
    bus = new BusRanked({ name: 'bus' });
    mediator = new MediatorRanked({ name: 'mediator', bus });
    first = new DummyActor('first', bus);
    new DummyActor('second', bus);
  });

  it('should need a bus that ranks its actors', () => {
    expect(() => new MediatorRanked({ name: 'mediator', bus: <any> new Bus({ name: 'plain' }) }))
      .toThrow(new TypeError('Mediator mediator needs a bus that ranks its actors, but got plain'));
  });

  it('should run the actor ranked highest for the action', async() => {
    await expect(mediator.mediate({ context, rank: 1 })).resolves.toEqual({ context, rank: 1, value: 'second' });
  });

  it('should reject where the bus fails to rank actors', async() => {
    await expect(mediator.mediate({ context, rank: -1 })).rejects.toThrow('negative rank');
  });

  it('should return the action where no actor is ranked for it', async() => {
    const action = { context, rank: 2 };
    await expect(mediator.mediate(action)).resolves.toBe(action);
  });

  it('should select the actor ranked highest for the action', async() => {
    expect((await mediator.mediateActor({ context, rank: 0 })).get()).toBe(first);
  });

  it('should fail to select an actor where none is ranked for the action', async() => {
    const result = await mediator.mediateActor({ context, rank: 2 });
    expect(result.isFailed()).toBe(true);
    expect(result.getFailMessage()).toContain('no actor ranked for the action');
    expect(result.getFailMessage()).toContain('No actor is ranked for the action');
  });

  it('should not mediate with test results', () => {
    expect(() => (<any> mediator).mediateWith()).toThrow('Method not supported.');
  });
});
