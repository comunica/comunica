import type { MediatorAnalyzeQueryOperation } from '@comunica/bus-analyze-query-operation';
import { tightenOutputVariables } from '@comunica/bus-analyze-query-operation';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { ActorQueryOperationTypedMediated } from '@comunica/bus-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type {
  Bindings,
  BindingsStream,
  ComunicaDataFactory,
  IActionContext,
  IQueryOperationResult,
  IQueryOperationResultBindings,
  MetadataVariable,
  TermsOrder,
} from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { BlankNodeBindingsScoped, BlankNodeLocalizer } from '@comunica/utils-data-factory';
import { getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { mapTermsNested, someTermsNested } from 'rdf-terms';

/**
 * A comunica Project Query Operation Actor.
 */
export class ActorQueryOperationProject extends ActorQueryOperationTypedMediated<Algebra.Project> {
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;

  public constructor(args: IActorQueryOperationProjectArgs) {
    super(args, Algebra.Types.PROJECT);
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async testOperation(_operation: Algebra.Project, _context: IActionContext): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async runOperation(operation: Algebra.Project, context: IActionContext):
  Promise<IQueryOperationResult> {
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);

    // Resolve the input
    const output: IQueryOperationResultBindings = getSafeBindings(
      await this.mediatorQueryOperation.mediate({ operation: operation.input, context }),
    );

    // Index variables
    const outputMetadata = await output.metadata();
    const variablesOutputIndexed: Record<string, MetadataVariable> = Object
      .fromEntries(outputMetadata.variables.map(entry => [ entry.variable.value, entry ]));
    const variablesOperation: MetadataVariable[] = operation.variables.map(v => ({ variable: v, canBeUndef: false }));
    const variablesOperationIndexed: Record<string, MetadataVariable> = Object
      .fromEntries(variablesOperation.map(entry => [ entry.variable.value, entry ]));

    // Find all variables that should be deleted from the input stream.
    const deleteVariables = outputMetadata.variables
      .filter(variable => !(variable.variable.value in variablesOperationIndexed));

    // Determine if variables can be undef
    // TODO(next major): leave the variables to the analysis, as its mediator becomes required.
    const variablesOutput: MetadataVariable[] = variablesOperation.map(variable => ({
      variable: variable.variable,
      canBeUndef: !(variable.variable.value in variablesOutputIndexed) ||
        variablesOutputIndexed[variable.variable.value].canBeUndef,
    }));

    const deleteVariableNames = new Set(deleteVariables.map(variable => variable.variable.value));
    const bindingsStream: BindingsStream = output.bindingsStream.map((bindings: Bindings) => {
      // Make sure the project variables are the only variables that are present in the bindings.
      if (deleteVariableNames.size > 0) {
        bindings = bindings.filter((_value, variable) => !deleteVariableNames.has(variable.value));
      }

      // Make sure that blank nodes with same labels are not reused over different bindings, as required by SPARQL 1.1.
      // Required for the BNODE() function: https://www.w3.org/TR/sparql11-query/#func-bnode
      // Blank nodes from sources are left untouched, so they keep their skolemized value.
      if (!ActorQueryOperationProject.hasScopedBlankNodes(bindings)) {
        return bindings;
      }
      const blankNodeLocalizer = new BlankNodeLocalizer(dataFactory);
      const localizeScopedBlankNode = (term: RDF.Term): RDF.Term =>
        term instanceof BlankNodeBindingsScoped ? blankNodeLocalizer.localize(term) : term;
      return bindings.map(term => term.termType === 'Quad' ?
        mapTermsNested(term, localizeScopedBlankNode, dataFactory) :
        localizeScopedBlankNode(term));
    });

    const result: IQueryOperationResultBindings = {
      type: 'bindings',
      bindingsStream,
      metadata: async() => ({
        ...outputMetadata,
        variables: variablesOutput,
        termOrder: ActorQueryOperationProject.projectTermOrder(outputMetadata.termOrder, variablesOperationIndexed),
      }),
    };
    tightenOutputVariables(
      this.mediatorAnalyzeQueryOperation,
      result,
      operation,
      context,
      [{ operation: operation.input, output }],
    );
    return result;
  }

  /**
   * Check if the given bindings contain a binding-scoped blank node, also inside quoted triples.
   * @param bindings Bindings.
   * @return If a binding-scoped blank node is present.
   */
  public static hasScopedBlankNodes(bindings: Bindings): boolean {
    const isScopedBlankNode = (term: RDF.Term): boolean => term instanceof BlankNodeBindingsScoped;
    for (const term of bindings.values()) {
      if (isScopedBlankNode(term) || (term.termType === 'Quad' && someTermsNested(term, isScopedBlankNode))) {
        return true;
      }
    }
    return false;
  }

  /**
   * Compute the term order that would apply on the projected variables.
   * @param termOrder The term order of the input.
   * @param variables The projected variables, by name.
   */
  public static projectTermOrder(
    termOrder: TermsOrder<RDF.Variable> | undefined,
    variables: Record<string, unknown>,
  ): TermsOrder<RDF.Variable> | undefined {
    if (!termOrder) {
      return undefined;
    }
    const end = termOrder.findIndex(entry => !(entry.term.value in variables));
    if (end === 0) {
      return undefined;
    }
    return end < 0 ? termOrder : termOrder.slice(0, end);
  }
}

export interface IActorQueryOperationProjectArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * The mediator over the analyze query operation bus, to tighten the variables of the output with,
   * analyzing the operation from the variables of its inputs. Without it, the output keeps its runtime variables.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}
