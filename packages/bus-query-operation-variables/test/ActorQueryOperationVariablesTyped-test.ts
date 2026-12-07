import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import type { IActorQueryOperationVariablesTypedMediatedArgs, MediatorQueryOperationVariables } from '../lib';
import {
  ActorQueryOperationVariablesTyped,
  ActorQueryOperationVariablesTypedMediated,
  BusQueryOperationVariables,
} from '../lib';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

class ActorPattern extends ActorQueryOperationVariablesTyped<Algebra.Pattern> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.PATTERN ]);
  }

  protected async getVariables(operation: Algebra.Pattern): Promise<MetadataVariable[]> {
    return [{ variable: <any> operation.subject, canBeUndef: false }];
  }
}

class ActorDistinct extends ActorQueryOperationVariablesTypedMediated<Algebra.Distinct> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.DISTINCT ]);
  }

  protected getVariables(operation: Algebra.Distinct, context: IActionContext): Promise<MetadataVariable[]> {
    return this.getInputVariables(operation.input, context);
  }
}

describe('ActorQueryOperationVariablesTyped', () => {
  const context = new ActionContext();
  const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
  let mediator: MediatorQueryOperationVariables;
  let actorPattern: ActorPattern;
  let actorDistinct: ActorDistinct;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    mediator = new MediatorRace({ name: 'mediator', bus });
    actorPattern = new ActorPattern({ name: 'pattern', bus, mediatorQueryOperationVariables: mediator });
    actorDistinct = new ActorDistinct({ name: 'distinct', bus, mediatorQueryOperationVariables: mediator });
  });

  it('should test on operations of its types', async() => {
    await expect(actorPattern.test({ operation: pattern, context })).resolves.toPassTestVoid();
  });

  it('should not test on operations of other types', async() => {
    await expect(actorPattern.test({ operation: AF.createDistinct(pattern), context })).resolves
      .toFailTest('Actor pattern only supports pattern operations, but got distinct');
  });

  it('should run on the operation', async() => {
    await expect(actorPattern.run({ operation: pattern, context })).resolves
      .toEqual({ variables: [{ variable: DF.variable('s'), canBeUndef: false }]});
  });

  it('should be reached through the bus on the operation type', async() => {
    await expect(mediator.mediate({ operation: AF.createDistinct(pattern), context })).resolves
      .toEqual({ variables: [{ variable: DF.variable('s'), canBeUndef: false }]});
  });

  it('should fall back to the variables in scope of inputs of types no actor handles', async() => {
    await expect(actorDistinct.run({ operation: AF.createDistinct(AF.createNop()), context })).resolves
      .toEqual({ variables: []});
    const graph = AF.createGraph(pattern, DF.variable('g'));
    await expect(actorDistinct.run({ operation: AF.createDistinct(graph), context })).resolves.toEqual({ variables: [
      { variable: DF.variable('s'), canBeUndef: true },
      { variable: DF.variable('o'), canBeUndef: true },
      { variable: DF.variable('g'), canBeUndef: true },
    ]});
  });

  it('should fail through the bus on operation types no actor handles', async() => {
    await expect(mediator.mediate({ operation: AF.createNop(), context })).rejects
      .toThrow('No actors are able to reply to a message in the bus bus');
  });
});
