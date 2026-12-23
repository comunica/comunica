import { ActorAbstractPath } from '@comunica/actor-abstract-path';
import type { MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type {
  Bindings,
  IQueryOperationResult,
  IActionContext,
  ComunicaDataFactory,
} from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type * as RDF from '@rdfjs/types';

/**
 * A comunica Path ZeroOrMore Query Operation Actor.
 */
export class ActorQueryOperationPathZeroOrMore extends ActorAbstractPath {
  public readonly mediatorMergeBindingsContext: MediatorMergeBindingsContext;

  public constructor(args: IActorQueryOperationPathZeroOrMoreArgs) {
    super(args, Algebra.Types.ZERO_OR_MORE_PATH);
    this.mediatorMergeBindingsContext = args.mediatorMergeBindingsContext;
  }

  public async runOperation(operation: Algebra.Path, context: IActionContext): Promise<IQueryOperationResult> {
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);
    const bindingsFactory = await BindingsFactory.create(this.mediatorMergeBindingsContext, context, dataFactory);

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

    const predicate = <Algebra.ZeroOrMorePath> operation.predicate;
    const sources = this.getPathSources(predicate);

    const sVar = operation.subject.termType === 'Variable';
    const oVar = operation.object.termType === 'Variable';

    if (operation.subject.termType === 'Variable' && operation.object.termType === 'Variable') {
      // Both subject and object are variables
      const results = await this.getNodes(operation, context, algebraFactory, sources);
      return {
        type: 'bindings',
        // If both variables are equal, no path has to be walked, as every node can be reached from itself
        bindingsStream: ActorAbstractPath.hasDistinctVariables(operation) ?
          this.walkFromAllSubjects(
            operation,
            predicate.path,
            results.bindingsStream,
            context,
            algebraFactory,
            bindingsFactory,
          ) :
          results.bindingsStream,
        metadata: async() => this.getPathMetadata(operation, await results.metadata()),
      };
    }
    if (!sVar && !oVar) {
      const variable = this.generateVariable(dataFactory);
      const starEval = await this.getObjectsPredicateStarEval(
        operation.subject,
        predicate.path,
        variable,
        operation.graph,
        context,
        true,
        algebraFactory,
        bindingsFactory,
      );
      const bindingsStream = starEval.bindingsStream.map<Bindings>((item) => {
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
        metadata: async() => this.getPathMetadata(operation, await starEval.metadata()),
      };
    }
    // If (sVar || oVar)
    const subject = sVar ? operation.object : operation.subject;
    const value: RDF.Variable = <RDF.Variable> (sVar ? operation.subject : operation.object);
    const pred = sVar ? algebraFactory.createInv(predicate.path) : predicate.path;
    const starEval = await this.getObjectsPredicateStarEval(
      subject,
      pred,
      value,
      operation.graph,
      context,
      true,
      algebraFactory,
      bindingsFactory,
    );
    return {
      type: 'bindings',
      bindingsStream: starEval.bindingsStream,
      metadata: async() => this.getPathMetadata(operation, await starEval.metadata()),
    };
  }
}

export interface IActorQueryOperationPathZeroOrMoreArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * A mediator for creating binding context merge handlers
   */
  mediatorMergeBindingsContext: MediatorMergeBindingsContext;
}
