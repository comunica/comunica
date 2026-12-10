import { ActionContext } from '@comunica/core';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import type { IActionAnalyzeQueryOperation, IActorAnalyzeQueryOperationArgs, IQueryOperationProperty } from '../lib';
import { ActorAnalyzeQueryOperation, BusAnalyzeQueryOperation } from '../lib';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

class ActorProperty extends ActorAnalyzeQueryOperation {
  public constructor(args: IActorAnalyzeQueryOperationArgs, propertyName: string, operationTypes?: string[]) {
    super(args, { name: propertyName, unknown: () => 'unknown', inContext: value => value }, operationTypes);
  }

  public async run(action: IActionAnalyzeQueryOperation): Promise<IActionAnalyzeQueryOperation> {
    return { ...action, value: this.name };
  }
}

/**
 * The actors a bus ranks for an action, highest first, as deferring through them gives them.
 * @param bus The bus.
 * @param action The action.
 * @return The actors.
 */
function ranking(bus: BusAnalyzeQueryOperation, action: IActionAnalyzeQueryOperation): ActorAnalyzeQueryOperation[] {
  const actors: ActorAnalyzeQueryOperation[] = [];
  for (let actor = bus.getHighestRanked(action); actor; actor = bus.getHighestRanked({ ...action, after: actor })) {
    actors.push(actor);
  }
  return actors;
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
    expect(ranking(bus, action)).toEqual([ patternHigh, patternLow, anyHigh, anyLow ]);
    expect(ranking(bus, { ...action, operation: AF.createNop() })).toEqual([ anyHigh, anyLow ]);
  });

  it('should rank no actor for a property no actor computes', () => {
    actor('pattern', 0, [ 'pattern' ], 'other');
    expect(ranking(bus, action)).toEqual([]);
    expect(bus.getHighestRanked(action)).toBeUndefined();
  });

  it('should not rank two actors for the same operations at the same priority, nor rank the second anywhere', () => {
    const first = actor('first', 1, [ 'pattern' ]);
    actor('any', 1);
    expect(() => actor('second', 1, [ 'path', 'pattern' ])).toThrow(new Error(
      'Actors first and second compute the description of the same operations at the same priority 1',
    ));
    expect(bus.getHighestRanked({ ...action, operation: <any> { type: 'path' }})?.name).toBe('any');
    expect(bus.getHighestRanked(action)).toBe(first);
  });

  it('should rank an actor once for an operation type it lists more than once', () => {
    const duplicate = actor('duplicate', 0, [ 'join', 'join' ]);
    expect(ranking(bus, { ...action, operation: <any> { type: 'join' }})).toEqual([ duplicate ]);
  });

  it('should refuse an actor with no operation types', () => {
    expect(() => actor('empty', 0, []))
      .toThrow(new Error('Actor empty has no operation types; leave them out for any type'));
    expect(ranking(bus, { ...action, operation: <any> { type: 'join' }})).toEqual([]);
  });

  it('should keep the actors for any type apart from an operation type named after a wildcard', () => {
    actor('anyHigh', 1);
    const anyLow = actor('anyLow', 0);
    expect(bus.getHighestRanked({ ...action, operation: <any> { type: '*' }, after: anyLow })).toBeUndefined();
  });

  it('should rank an actor again once it subscribes or unsubscribes', () => {
    const low = actor('low', 0, [ 'pattern' ]);
    const high = actor('high', 1, [ 'pattern' ]);
    expect(ranking(bus, action)).toEqual([ high, low ]);
    expect(bus.unsubscribe(high)).toBe(true);
    expect(ranking(bus, action)).toEqual([ low ]);
    expect(bus.unsubscribe(high)).toBe(false);
  });

  it('should not rank an actor it never subscribed', () => {
    const other = new BusAnalyzeQueryOperation({ name: 'other' });
    const forAnyType = new ActorProperty({ name: 'forAnyType', bus: other, priority: 0 }, 'description');
    const forType = new ActorProperty({ name: 'forType', bus: other, priority: 0 }, 'description', [ 'pattern' ]);
    expect(bus.unsubscribe(forAnyType)).toBe(false);
    expect(bus.unsubscribe(forType)).toBe(false);
    expect(ranking(bus, action)).toEqual([]);
  });

  it('should refuse to order actors by their dependencies, and not rank such an actor', () => {
    const low = actor('low', 0);
    expect(() => new ActorProperty({ name: 'high', bus, priority: 1, beforeActors: [ low ]}, 'description'))
      .toThrow(new Error(
        'Actor high is ordered through beforeActors, while bus bus ranks its actors by their priority',
      ));
    expect(ranking(bus, action)).toEqual([ low ]);
  });

  it('should give the actor ranked highest, or right below the one an action defers from', () => {
    const low = actor('low', 0, [ 'pattern' ]);
    const high = actor('high', 1, [ 'pattern' ]);
    expect(bus.getHighestRanked(action)).toBe(high);
    expect(bus.getHighestRanked({ ...action, after: high })).toBe(low);
    expect(bus.getHighestRanked({ ...action, after: low })).toBeUndefined();
  });

  it('should rank the actors for any type below those for the type of the operation', () => {
    const forType = actor('forType', 0, [ 'pattern' ]);
    const anyHigh = actor('anyHigh', 2);
    const anyLow = actor('anyLow', 1);
    expect(bus.getHighestRanked({ ...action, after: forType })).toBe(anyHigh);
    expect(bus.getHighestRanked({ ...action, after: anyHigh })).toBe(anyLow);
    expect(bus.getHighestRanked({ ...action, operation: AF.createNop() })).toBe(anyHigh);
  });

  it('should not let an actor defer an operation it is not ranked for', () => {
    const path = actor('path', 0, [ 'path' ]);
    expect(() => bus.getHighestRanked({ ...action, after: path })).toThrow(new Error(
      'Actor path defers the description of a pattern operation, for which it is not ranked',
    ));
  });

  it('should pass the test of an actor for every action', async() => {
    expect((await actor('pattern', 0, [ 'pattern' ]).test()).isPassed()).toBe(true);
  });
});
