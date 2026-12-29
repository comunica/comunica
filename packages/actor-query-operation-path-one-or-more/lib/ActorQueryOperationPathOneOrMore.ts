import { ActorAbstractPath } from '@comunica/actor-abstract-path';
import type { MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type {
  IQueryOperationResultBindings,
  Bindings,
  IQueryOperationResult,
  IActionContext,
  ComunicaDataFactory,
} from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { getSafeBindings, groupRepeatedSubOperations } from '@comunica/utils-query-operation';
import { BufferedIterator, MultiTransformIterator, TransformIterator } from 'asynciterator';

/**
 * A comunica Path OneOrMore Query Operation Actor.
 */
export class ActorQueryOperationPathOneOrMore extends ActorAbstractPath {
  /**
   * The number of steps that a path is assumed to have, as the actual number is only known after walking it.
   * PostgreSQL assumes the same number of iterations for recursive queries.
   */
  public static readonly ASSUMED_PATH_LENGTH = 10;

  public readonly mediatorMergeBindingsContext: MediatorMergeBindingsContext;

  public constructor(args: IActorQueryOperationPathOneOrMoreArgs) {
    super(args, Algebra.Types.ONE_OR_MORE_PATH);
    this.mediatorMergeBindingsContext = args.mediatorMergeBindingsContext;
  }

  public async runOperation(operation: Algebra.Path, context: IActionContext): Promise<IQueryOperationResult> {
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);
    const bindingsFactory = await BindingsFactory.create(
      this.mediatorMergeBindingsContext,
      context,
      dataFactory,
    );

    const tripleTermPatterns = await this
      .runOperationTripleTermPatterns(operation, context, algebraFactory, bindingsFactory);
    if (tripleTermPatterns) {
      return tripleTermPatterns;
    }

    const distinct = await this.isPathArbitraryLengthDistinct(algebraFactory, context, operation);
    if (distinct.operation) {
      return distinct.operation;
    }

    context = distinct.context;

    const predicate = <Algebra.OneOrMorePath> operation.predicate;

    if (operation.subject.termType !== 'Variable' && operation.object.termType === 'Variable') {
      const objectVar = operation.object;
      const starEval = await this.getObjectsPredicateStarEval(
        operation.subject,
        predicate.path,
        objectVar,
        operation.graph,
        context,
        false,
        algebraFactory,
        bindingsFactory,
      );
      return {
        type: 'bindings',
        bindingsStream: starEval.bindingsStream,
        metadata: async() => this.getPathMetadata(operation, await starEval.metadata()),
      };
    }
    if (operation.subject.termType === 'Variable' && operation.subject.equals(operation.object)) {
      const subjectVar = operation.subject;
      const objectVar = this.generateVariable(dataFactory, operation);
      const results = getSafeBindings(await this.mediatorQueryOperation.mediate({
        context,
        operation: algebraFactory.createPath(subjectVar, predicate, objectVar, operation.graph),
      }));
      const bindingsStream = results.bindingsStream.map<Bindings>(bindings =>
        bindings.get(subjectVar)!.equals(bindings.get(objectVar)) ? bindings.delete(objectVar) : null);
      return {
        type: 'bindings',
        bindingsStream,
        metadata: async() => this.getPathMetadata(operation, await results.metadata(), [ subjectVar, operation.graph ]),
      };
    }
    if (operation.subject.termType === 'Variable' && operation.object.termType === 'Variable') {
      // Get all the results of subjects with same predicate, but once, then fill in first variable for those
      const single = algebraFactory.createDistinct(
        algebraFactory.createPath(operation.subject, predicate.path, operation.object, operation.graph),
      );
      const results = getSafeBindings(
        await this.mediatorQueryOperation.mediate({ context, operation: single }),
      );
      const subjectVar = operation.subject;
      const objectVar = operation.object;

      const termHashes = {};
      // The path is walked by evaluating one sub-path per reached term,
      // so group those evaluations in the physical query plan
      const alpContext = groupRepeatedSubOperations(context, 'alp', this.name);

      const bindingsStream: MultiTransformIterator<Bindings, Bindings> = new MultiTransformIterator(
        results.bindingsStream,
        {
          multiTransform: (bindings: Bindings) => {
            const subject = bindings.get(subjectVar);
            const object = bindings.get(objectVar);
            const graph = operation.graph.termType === 'Variable' ? bindings.get(operation.graph) : operation.graph;
            return new TransformIterator<Bindings>(
              async() => {
                const it = new BufferedIterator<Bindings>();
                await this.getSubjectAndObjectBindingsPredicateStar(
                  subjectVar,
                  objectVar,
                  subject!,
                  object!,
                  predicate.path,
                  graph!,
                  alpContext,
                  termHashes,
                  {},
                  it,
                  { count: 0 },
                  algebraFactory,
                  bindingsFactory,
                );
                return it.map<Bindings>((item) => {
                  if (operation.graph.termType === 'Variable') {
                    item = item.set(operation.graph, graph!);
                  }
                  return item;
                });
              },
              { autoStart: false, maxBufferSize: 128 },
            );
          },
          autoStart: false,
        },
      );
      return {
        type: 'bindings',
        bindingsStream,
        metadata: async() => {
          const metadata = await results.metadata();
          // The results are only the first step of each path, and are walked further one by one,
          // which only adds new values for the object
          return this.getPathMetadata(operation, {
            ...metadata,
            cardinality: {
              ...metadata.cardinality,
              value: metadata.cardinality.value * ActorQueryOperationPathOneOrMore.ASSUMED_PATH_LENGTH,
            },
          }, [ subjectVar, operation.graph ]);
        },
      };
    }
    if (operation.subject.termType === 'Variable' && operation.object.termType !== 'Variable') {
      return <Promise<IQueryOperationResultBindings>> this.mediatorQueryOperation.mediate({
        context,
        operation: algebraFactory.createPath(
          operation.object,
          algebraFactory.createOneOrMorePath(algebraFactory.createInv(predicate.path)),
          operation.subject,
          operation.graph,
        ),
      });
    }
    // If (!sVar && !oVar)
    const variable = this.generateVariable(dataFactory);
    const results = getSafeBindings(await this.mediatorQueryOperation.mediate({
      context,
      operation: algebraFactory.createPath(operation.subject, predicate, variable, operation.graph),
    }));
    const bindingsStream = results.bindingsStream.map<Bindings>((item) => {
      if (operation.object.equals(item.get(variable))) {
        return operation.graph.termType === 'Variable' ?
          bindingsFactory.bindings([[ operation.graph, item.get(operation.graph)! ]]) :
          bindingsFactory.bindings();
      }
      return null;
    });
    return {
      type: 'bindings',
      bindingsStream,
      metadata: async() => this.getPathMetadata(operation, await results.metadata()),
    };
  }
}

export interface IActorQueryOperationPathOneOrMoreArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * A mediator for creating binding context merge handlers
   */
  mediatorMergeBindingsContext: MediatorMergeBindingsContext;
}
