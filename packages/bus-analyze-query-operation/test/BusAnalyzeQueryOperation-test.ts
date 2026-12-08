import { ActionContext } from '@comunica/core';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import type { IActionAnalyzeQueryOperation, IActorAnalyzeQueryOperationArgs, IQueryOperationProperty } from '../lib';
import { ActorAnalyzeQueryOperation, BusAnalyzeQueryOperation } from '../lib';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

class ActorAnyProperty extends ActorAnalyzeQueryOperation {
  public constructor(args: IActorAnalyzeQueryOperationArgs) {
    super(args);
  }

  public async test(): Promise<any> {
    return null;
  }

  public async run(action: IActionAnalyzeQueryOperation): Promise<IActionAnalyzeQueryOperation> {
    return action;
  }
}

class ActorProperty extends ActorAnyProperty {
  public constructor(args: IActorAnalyzeQueryOperationArgs, public readonly property: IQueryOperationProperty<any>) {
    super(<IActorAnalyzeQueryOperationArgs>{ ...args, propertyName: property.name });
  }
}

describe('BusAnalyzeQueryOperation', () => {
  const property: IQueryOperationProperty<string> = {
    name: 'description',
    combine: valueA => valueA,
    unknown: () => 'unknown',
    inContext: value => value,
  };
  const action: IActionAnalyzeQueryOperation = {
    operation: AF.createNop(),
    property,
    context: new ActionContext(),
  };
  let bus: BusAnalyzeQueryOperation;

  beforeEach(() => {
    bus = new BusAnalyzeQueryOperation({ name: 'bus' });
  });

  it('should publish to actors computing the property of the action', () => {
    const actor = new ActorProperty({ name: 'actor', bus }, property);
    const other = new ActorProperty({ name: 'other', bus }, { ...property, name: 'other' });
    expect(bus.publish(action).map(reply => reply.actor)).toEqual([ actor ]);
    expect(bus.publish({ ...action, property: other.property }).map(reply => reply.actor)).toEqual([ other ]);
  });

  it('should publish every action to actors without a single property', () => {
    let actor: ActorAnyProperty | undefined;
    expect(() => {
      actor = new ActorAnyProperty({ name: 'actor', bus });
    }).not.toThrow();
    expect(bus.publish(action).map(reply => reply.actor)).toEqual([ actor ]);
    expect(bus.unsubscribe(actor!)).toBe(true);
  });
});
