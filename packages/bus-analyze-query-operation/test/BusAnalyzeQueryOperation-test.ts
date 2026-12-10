import { ActionContext } from '@comunica/core';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import type { IActionAnalyzeQueryOperation, IActorAnalyzeQueryOperationArgs, IQueryOperationProperty } from '../lib';
import { ActorAnalyzeQueryOperation, BusAnalyzeQueryOperation } from '../lib';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

class ActorProperty extends ActorAnalyzeQueryOperation {
  public constructor(args: IActorAnalyzeQueryOperationArgs, propertyName: string, operationTypes?: string[]) {
    super(args, propertyName, operationTypes);
  }

  public async run(action: IActionAnalyzeQueryOperation): Promise<IActionAnalyzeQueryOperation> {
    return { ...action, value: this.name };
  }
}

describe('BusAnalyzeQueryOperation', () => {
  const property: IQueryOperationProperty<string> = {
    name: 'description',
    unknown: () => 'unknown',
    inContext: value => value,
  };
  const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
  const action: IActionAnalyzeQueryOperation = { operation: pattern, property, context: new ActionContext() };
  let bus: BusAnalyzeQueryOperation;
  let actor: (name: string, priority: number, operationTypes?: string[], propertyName?: string) => ActorProperty;

  beforeEach(() => {
    bus = new BusAnalyzeQueryOperation({ name: 'bus' });
    actor = (name, priority, operationTypes, propertyName = 'description') =>
      new ActorProperty({ name, bus, priority }, propertyName, operationTypes);
  });

  it('should rank the actors for the operation type by priority, followed by those for any type', () => {
    const anyLow = actor('anyLow', 5);
    const patternLow = actor('patternLow', 0, [ 'pattern' ]);
    const anyHigh = actor('anyHigh', 10);
    const patternHigh = actor('patternHigh', 2, [ 'pattern', 'path' ]);
    actor('distinct', 3, [ 'distinct' ]);
    actor('other', 4, [ 'pattern' ], 'other');
    expect(bus.rank(action)).toEqual([ patternHigh, patternLow, anyHigh, anyLow ]);
    expect(bus.rank({ ...action, operation: AF.createNop() })).toEqual([ anyHigh, anyLow ]);
  });

  it('should rank no actor for a property no actor computes', () => {
    actor('pattern', 0, [ 'pattern' ], 'other');
    expect(bus.rank(action)).toEqual([]);
    expect(bus.getHighestRanked(action)).toBeUndefined();
  });

  it('should not rank two actors for the same operations at the same priority', () => {
    actor('first', 1, [ 'pattern' ]);
    actor('any', 1);
    expect(() => actor('second', 1, [ 'path', 'pattern' ])).toThrow(new Error(
      'Actors first and second compute the description of the same operations at the same priority 1',
    ));
  });

  it('should rank an actor again once it subscribes or unsubscribes', () => {
    const low = actor('low', 0, [ 'pattern' ]);
    expect(bus.rank(action)).toBe(bus.rank(action));
    const high = actor('high', 1, [ 'pattern' ]);
    expect(bus.rank(action)).toEqual([ high, low ]);
    expect(bus.unsubscribe(high)).toBe(true);
    expect(bus.rank(action)).toEqual([ low ]);
    expect(bus.unsubscribe(high)).toBe(false);
  });

  it('should give the actor ranked highest, or right below the one an action defers from', () => {
    const low = actor('low', 0, [ 'pattern' ]);
    const high = actor('high', 1, [ 'pattern' ]);
    expect(bus.getHighestRanked(action)).toBe(high);
    expect(bus.getHighestRanked({ ...action, after: high })).toBe(low);
    expect(bus.getHighestRanked({ ...action, after: low })).toBeUndefined();
  });

  it('should not let an actor defer an operation it is not ranked for', () => {
    const path = actor('path', 0, [ 'path' ]);
    expect(() => bus.getHighestRanked({ ...action, after: path })).toThrow(new Error(
      'Actor path defers the description of a pattern operation, for which it is not ranked',
    ));
  });

  it('should pass the test of an actor for every action', async() => {
    await expect(actor('any', 0).test()).resolves.toEqual(expect.objectContaining({ isPassed: expect.any(Function) }));
    expect((await actor('pattern', 0, [ 'pattern' ]).test()).isPassed()).toBe(true);
  });
});
