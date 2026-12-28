import { ActorAbstractPath } from '@comunica/actor-abstract-path';
import type { MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type {
  IQueryOperationResultBindings,
  Bindings,
  IQueryOperationResult,
  IActionContext,
  ComunicaDataFactory,
} from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { getSafeBindings } from '@comunica/utils-query-operation';

/**
 * A comunica Path OneOrMore Query Operation Actor.
 */
export class ActorQueryOperationPathOneOrMore extends ActorAbstractPath {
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

    if (ActorAbstractPath.hasDistinctVariables(operation)) {
      // Walking from all subjects already produces distinct results
      context = context.set(KeysQueryOperation.isPathArbitraryLengthDistinctKey, false);
    } else {
      const distinct = await this.isPathArbitraryLengthDistinct(algebraFactory, context, operation);
      if (distinct.operation) {
        return distinct.operation;
      }
      context = distinct.context;
    }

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
      return {
        type: 'bindings',
        bindingsStream: this.walkFromAllSubjects(
          operation,
          predicate.path,
          results.bindingsStream,
          context,
          algebraFactory,
          bindingsFactory,
        ),
        // Results are expanded one by one, and only into new values for the object
        metadata: async() => this
          .getPathMetadata(operation, await results.metadata(), [ operation.subject, operation.graph ]),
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
