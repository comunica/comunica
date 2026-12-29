import { ActorAbstractPath } from '@comunica/actor-abstract-path';
import type { MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type {
  Bindings,
  IQueryOperationResult,
  IActionContext,
  BindingsStream,
  ComunicaDataFactory,
  MetadataBindings,
} from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import {
  ArrayIterator,
  SingletonIterator,
  UnionIterator,
} from 'asynciterator';

/**
 * A comunica Path ZeroOrOne Query Operation Actor.
 */
export class ActorQueryOperationPathZeroOrOne extends ActorAbstractPath {
  public readonly mediatorMergeBindingsContext: MediatorMergeBindingsContext;

  public constructor(args: IActorQueryOperationPathZeroOrOneArgs) {
    super(args, Algebra.Types.ZERO_OR_ONE_PATH);
    this.mediatorMergeBindingsContext = args.mediatorMergeBindingsContext;
  }

  public async runOperation(
    operation: Algebra.Path,
    context: IActionContext,
  ): Promise<IQueryOperationResult> {
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);
    const bindingsFactory = await BindingsFactory.create(this.mediatorMergeBindingsContext, context, dataFactory);

    const tripleTermPatterns = await this
      .runOperationTripleTermPatterns(operation, context, algebraFactory, bindingsFactory);
    if (tripleTermPatterns) {
      return tripleTermPatterns;
    }

    const predicate = <Algebra.ZeroOrOnePath> operation.predicate;
    const sources = this.getPathSources(predicate);

    // Both subject and object non-variables
    if (operation.subject.termType !== 'Variable' &&
      operation.object.termType !== 'Variable' &&
      operation.subject.equals(operation.object)) {
      return {
        type: 'bindings',
        bindingsStream: new SingletonIterator<RDF.Bindings>(bindingsFactory.bindings()),
        metadata: () => Promise.resolve({
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 1 },
          variables: [],
        }),
      };
    }

    // Check if we require a distinct path operation
    const distinct = await this.isPathArbitraryLengthDistinct(algebraFactory, context, operation);
    if (distinct.operation) {
      return distinct.operation;
    }
    context = distinct.context;

    // Create an operator that resolve to the "One" part
    const bindingsOne = getSafeBindings(await this.mediatorQueryOperation.mediate({
      context,
      operation: algebraFactory.createPath(operation.subject, predicate.path, operation.object, operation.graph),
    }));

    // Determine the "Zero" part based on the variable-ness of subject and object
    let bindingsStreamZero: BindingsStream;
    if (operation.subject.termType === 'Variable' && operation.object.termType === 'Variable') {
      // Both subject and object are variables
      bindingsStreamZero = (await this.getNodes(operation, context, algebraFactory, sources)).bindingsStream;
    } else {
      // If subject or object is not a variable, then determining the "Zero" part is simple.
      const bindingsZero: Bindings[] = [];
      if (operation.subject.termType === 'Variable') {
        bindingsZero.push(bindingsFactory.bindings([[ operation.subject, operation.object ]]));
      }
      if (operation.object.termType === 'Variable') {
        bindingsZero.push(bindingsFactory.bindings([[ operation.object, operation.subject ]]));
      }
      bindingsStreamZero = new ArrayIterator(bindingsZero, { autoStart: false });
    }

    // Without autoStart: false, an empty stream could end before its consumer listens to it
    const bindingsStream = new UnionIterator([ bindingsStreamZero, bindingsOne.bindingsStream ], { autoStart: false });

    const metadata = async(): Promise<MetadataBindings> => {
      const innerMetadata = await bindingsOne.metadata();
      return this.getPathMetadata(operation, {
        ...innerMetadata,
        cardinality: {
          ...innerMetadata.cardinality,
          // Add one to cardinality because we allow *ZERO* or more.
          value: innerMetadata.cardinality.value + 1,
        },
      });
    };

    return {
      type: 'bindings',
      bindingsStream,
      metadata,
    };
  }
}
export interface IActorQueryOperationPathZeroOrOneArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * A mediator for creating binding context merge handlers
   */
  mediatorMergeBindingsContext: MediatorMergeBindingsContext;
}
