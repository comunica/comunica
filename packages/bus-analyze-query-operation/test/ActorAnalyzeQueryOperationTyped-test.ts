import { ActionContext } from '@comunica/core';
import { MediatorRanked } from '@comunica/mediator-ranked';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import type {
  IActionAnalyzeQueryOperation,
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
  unknown: () => Number.POSITIVE_INFINITY,
};

const PROPERTY_OTHER: IQueryOperationProperty<string> = {
  name: 'other',
  unknown: () => 'unknown',
};

class ActorPattern extends ActorAnalyzeQueryOperationTyped<number, Algebra.Pattern> {
  public constructor(args: IActorAnalyzeQueryOperationTypedArgs, private readonly maxSolutions: number) {
    super(args, PROPERTY_MAX_SOLUTIONS, [ Algebra.Types.PATTERN ]);
  }

  protected async analyze(): Promise<number> {
    return this.maxSolutions;
  }
}

/**
 * Overrides the actors below it for patterns with a constant subject, deferring to them for the others.
 */
class ActorPatternConstantSubject extends ActorAnalyzeQueryOperationTyped<number, Algebra.Pattern> {
  public constructor(args: IActorAnalyzeQueryOperationTypedArgs) {
    super(args, PROPERTY_MAX_SOLUTIONS, [ Algebra.Types.PATTERN ]);
  }

  protected async analyze(operation: Algebra.Pattern, action: IActionAnalyzeQueryOperation): Promise<number> {
    const below = await this.next(action);
    return operation.subject.termType === 'Variable' ? below : Math.min(below, 1);
  }
}

class ActorDistinct extends ActorAnalyzeQueryOperationTyped<number, Algebra.Distinct> {
  public constructor(args: IActorAnalyzeQueryOperationTypedArgs) {
    super(args, PROPERTY_MAX_SOLUTIONS, [ Algebra.Types.DISTINCT ]);
  }

  protected analyze(operation: Algebra.Distinct, action: IActionAnalyzeQueryOperation): Promise<number> {
    return this.analyzeInput(operation.input, action);
  }
}

/**
 * Fails while computing its value rather than in the promise it returns.
 */
class ActorFailing extends ActorAnalyzeQueryOperationTyped<number, Algebra.Pattern> {
  public constructor(args: IActorAnalyzeQueryOperationTypedArgs) {
    super(args, PROPERTY_MAX_SOLUTIONS, [ Algebra.Types.PATTERN ]);
  }

  protected analyze(): Promise<number> {
    throw new Error('analysis failed');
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
    mediator = new MediatorRanked({ name: 'mediator', bus });
    actorPattern = new ActorPattern({ name: 'pattern', bus, mediatorAnalyzeQueryOperation: mediator, priority: 0 }, 2);
    new ActorDistinct({ name: 'distinct', bus, mediatorAnalyzeQueryOperation: mediator, priority: 0 });
  });

  it('should be ranked for operations of its types', () => {
    expect(actorPattern.operationTypes).toEqual([ Algebra.Types.PATTERN ]);
    expect(bus.getHighestRanked({ operation: pattern, property: PROPERTY_MAX_SOLUTIONS, context })).toBe(actorPattern);
  });

  it('should compute the value of the operation', async() => {
    const action = { operation: pattern, property: PROPERTY_MAX_SOLUTIONS, context };
    await expect(actorPattern.run(action)).resolves.toEqual({ ...action, value: 2 });
  });

  it('should reject where computing the value fails', async() => {
    const failing = new ActorFailing({ name: 'failing', bus, mediatorAnalyzeQueryOperation: mediator, priority: 1 });
    await expect(failing.run({ operation: pattern, property: PROPERTY_MAX_SOLUTIONS, context }))
      .rejects.toThrow('analysis failed');
  });

  it('should compute the property of inputs through the bus', async() => {
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, AF.createDistinct(pattern), context))
      .resolves.toBe(2);
  });

  it('should take the values the action gives for inputs instead of computing them', async() => {
    const distinct = AF.createDistinct(pattern);
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, distinct, context, new Map([[ pattern, 7 ]])))
      .resolves.toBe(7);
  });

  it('should pass the values given for inputs on to the actors ranked below', async() => {
    const distinct = AF.createDistinct(pattern);
    const higher = new ActorDistinct({ name: 'higher', bus, mediatorAnalyzeQueryOperation: mediator, priority: 1 });
    jest.spyOn(<any> higher, 'analyze').mockImplementation((_operation, action) => (<any> higher).next(action));
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, distinct, context, new Map([[ pattern, 7 ]])))
      .resolves.toBe(7);
  });

  it('should be overridden by an actor of a higher priority', async() => {
    new ActorPattern({ name: 'higher', bus, mediatorAnalyzeQueryOperation: mediator, priority: 1 }, 5);
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, pattern, context)).resolves.toBe(5);
  });

  it('should let an actor overriding it defer to it', async() => {
    new ActorPatternConstantSubject({ name: 'constant', bus, mediatorAnalyzeQueryOperation: mediator, priority: 1 });
    const constantSubject = AF.createPattern(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.variable('o'));
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, pattern, context)).resolves.toBe(2);
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, constantSubject, context)).resolves.toBe(1);
  });

  it('should defer to the unknown value where no actor is ranked below', async() => {
    bus.unsubscribe(actorPattern);
    new ActorPatternConstantSubject({ name: 'constant', bus, mediatorAnalyzeQueryOperation: mediator, priority: 1 });
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, pattern, context))
      .resolves.toBe(Number.POSITIVE_INFINITY);
  });

  it('should fall back to the unknown value for inputs of types no actor handles', async() => {
    await expect(analyzeQueryOperation(mediator, PROPERTY_MAX_SOLUTIONS, AF.createDistinct(AF.createNop()), context))
      .resolves.toBe(Number.POSITIVE_INFINITY);
  });

  it('should only compute its own property', async() => {
    await expect(analyzeQueryOperation(mediator, PROPERTY_OTHER, pattern, context)).resolves.toBe('unknown');
  });
});
