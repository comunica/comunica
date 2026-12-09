import { ActionContext } from '@comunica/core';
import { MediatorCombinePipeline } from '@comunica/mediator-combine-pipeline';
import type { IActionContext } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import type {
  IActorAnalyzeQueryOperationTypedArgs,
  IQueryOperationProperty,
  MediatorAnalyzeQueryOperation,
} from '../lib';
import { ActorAnalyzeQueryOperationTyped, analyzeQueryOperation, BusAnalyzeQueryOperation } from '../lib';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

/**
 * An upper bound on the number of solutions of an operation.
 */
const PROPERTY_MAX_SOLUTIONS: IQueryOperationProperty<number> = {
  name: 'maxSolutions',
  combine: Math.min,
  unknown: () => Number.POSITIVE_INFINITY,
  inContext: maxSolutions => maxSolutions,
};

const PROPERTY_OTHER: IQueryOperationProperty<string> = {
  name: 'other',
  combine: valueA => valueA,
  unknown: () => 'unknown',
  inContext: value => value,
};

class ActorPattern extends ActorAnalyzeQueryOperationTyped<number, Algebra.Pattern> {
  public constructor(args: IActorAnalyzeQueryOperationTypedArgs, private readonly maxSolutions: number) {
    super(args, PROPERTY_MAX_SOLUTIONS, [ Algebra.Types.PATTERN ]);
  }

  protected async analyze(): Promise<number> {
    return this.maxSolutions;
  }
}

class ActorDistinct extends ActorAnalyzeQueryOperationTyped<number, Algebra.Distinct> {
  public constructor(args: IActorAnalyzeQueryOperationTypedArgs) {
    super(args, PROPERTY_MAX_SOLUTIONS, [ Algebra.Types.DISTINCT ]);
  }

  protected analyze(operation: Algebra.Distinct, context: IActionContext): Promise<number> {
    return analyzeQueryOperation(this.mediatorAnalyzeQueryOperation, PROPERTY_MAX_SOLUTIONS, operation.input, context);
  }
}

describe('ActorAnalyzeQueryOperationTyped', () => {
  const context = new ActionContext();
  const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
  let bus: BusAnalyzeQueryOperation;
  let mediator: MediatorAnalyzeQueryOperation;
  let actorPattern: ActorPattern;

  beforeEach(() => {
    bus = new BusAnalyzeQueryOperation({ name: 'bus' });
    mediator = new MediatorCombinePipeline({ name: 'mediator', bus, filterFailures: true });
    actorPattern = new ActorPattern({ name: 'pattern', bus, mediatorAnalyzeQueryOperation: mediator }, 2);
    new ActorDistinct({ name: 'distinct', bus, mediatorAnalyzeQueryOperation: mediator });
  });

  it('should test on operations of its types', async() => {
    await expect(actorPattern.test({ operation: pattern, property: PROPERTY_MAX_SOLUTIONS, context }))
      .resolves.toPassTestVoid();
  });

  it('should not test on other properties', async() => {
    await expect(actorPattern.test({ operation: pattern, property: PROPERTY_OTHER, context })).resolves
      .toFailTest('Actor pattern only computes the maxSolutions, but got other');
  });

  it('should not test on operations of other types', async() => {
    const operation = AF.createDistinct(pattern);
    await expect(actorPattern.test({ operation, property: PROPERTY_MAX_SOLUTIONS, context })).resolves
      .toFailTest('Actor pattern only computes the maxSolutions of pattern operations, but got distinct');
  });

  it('should compute the value of the operation', async() => {
    const action = { operation: pattern, property: PROPERTY_MAX_SOLUTIONS, context };
    await expect(actorPattern.run(action)).resolves.toEqual({ ...action, value: 2 });
  });

  it('should tighten the value computed so far', async() => {
    const action = { operation: pattern, property: PROPERTY_MAX_SOLUTIONS, context };
    await expect(actorPattern.run({ ...action, value: 1 })).resolves.toEqual({ ...action, value: 1 });
    await expect(actorPattern.run({ ...action, value: 3 })).resolves.toEqual({ ...action, value: 2 });
  });

  it('should compute the property of inputs through the bus', async() => {
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, AF.createDistinct(pattern), context))
      .resolves.toBe(2);
  });

  it('should combine the values of all actors computing the property of an operation', async() => {
    new ActorPattern({ name: 'tighter', bus, mediatorAnalyzeQueryOperation: mediator }, 1);
    new ActorPattern({ name: 'looser', bus, mediatorAnalyzeQueryOperation: mediator }, 3);
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, pattern, context)).resolves.toBe(1);
  });

  it('should fall back to the unknown value for inputs of types no actor handles', async() => {
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, AF.createDistinct(AF.createNop()), context))
      .resolves.toBe(Number.POSITIVE_INFINITY);
  });

  it('should only compute its own property', async() => {
    await expect(analyzeQueryOperation(mediator, PROPERTY_OTHER, pattern, context)).resolves.toBe('unknown');
  });
});
