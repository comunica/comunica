import type {
  IActionQuerySerialize,
  IActorQuerySerializeOutput,
  IActorQuerySerializeArgs,
} from '@comunica/bus-query-serialize';
import { ActorQuerySerialize } from '@comunica/bus-query-serialize';
import type { TestResult, IActorTest } from '@comunica/core';
import { passTestVoid, failTest } from '@comunica/core';
import { algebraUtils } from '@comunica/utils-algebra';
import { toAst } from '@traqula/algebra-sparql-1-2';
import type { Algebra as TraqualAlgebra } from '@traqula/algebra-transformations-1-2';
import { traqulaIndentation } from '@traqula/core';
import { Generator } from '@traqula/generator-sparql-1-2';

/**
 * A comunica SPARQL Query Serialize Actor.
 */
export class ActorQuerySerializeSparql extends ActorQuerySerialize {
  /**
   * Shared by all runs, as building a generator costs more than generating a typical query.
   */
  private readonly generator = new Generator();

  public constructor(args: IActorQuerySerializeArgs) {
    super(args);
  }

  public async test(action: IActionQuerySerialize): Promise<TestResult<IActorTest>> {
    if (action.queryFormat.language !== 'sparql') {
      return failTest('This actor can only serialize SPARQL queries');
    }
    return passTestVoid();
  }

  public async run(action: IActionQuerySerialize): Promise<IActorQuerySerializeOutput> {
    // This query source handles the Known Algebra from @comunica/utils-algebra.
    // Traverses operation with our transformer -> does not step into metadata, supporting cyclic references.
    const ast = toAst(<TraqualAlgebra.Operation> action.operation, {
      algebraTransformer: algebraUtils.transformer,
    });
    const query = this.generator.generate(ast, {
      [traqulaIndentation]: action.newlines === false ? -1 : 0,
      indentInc: action.indentWidth ?? 2,
    }).trim();

    return { query };
  }
}
