import { ActionContext, Bus } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorRdfJoinSelectivityVariableCounting, JoinTypes } from '../lib/ActorRdfJoinSelectivityVariableCounting';
import '@comunica/utils-jest';

const F = new AlgebraFactory();
const DF = new DataFactory();

describe('ActorRdfJoinSelectivityVariableCounting', () => {
  let bus: any;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    context = new ActionContext();
  });

  describe('An ActorRdfJoinSelectivityVariableCounting instance', () => {
    let actor: ActorRdfJoinSelectivityVariableCounting;

    beforeEach(() => {
      actor = new ActorRdfJoinSelectivityVariableCounting({ name: 'actor', bus });
    });

    describe('test', () => {
      it('should return 0.5', async() => {
        await expect(actor.test(<any> {})).resolves.toPassTest({ accuracy: 0.5 });
      });
    });

    describe('getPatternCost', () => {
      it('should handle a pattern without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getPatternCost(F.createPattern(
          DF.namedNode('ex:s'),
          DF.namedNode('ex:p'),
          DF.namedNode('ex:o'),
          DF.namedNode('ex:g'),
        ))).toEqual(1 / 9);
      });

      it('should handle a pattern with all variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getPatternCost(F.createPattern(
          DF.variable('ex:s'),
          DF.variable('ex:p'),
          DF.variable('ex:o'),
          DF.variable('ex:g'),
        ))).toBe(1);
      });

      it('should handle a pattern with some variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getPatternCost(F.createPattern(
          DF.variable('ex:s'),
          DF.namedNode('ex:p'),
          DF.variable('ex:o'),
          DF.namedNode('ex:g'),
        ))).toEqual(7 / 9);
      });

      it('should handle a path with some variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getPatternCost(F.createPath(
          DF.variable('ex:s'),
          <any> {},
          DF.variable('ex:o'),
          DF.namedNode('ex:g'),
        ))).toEqual(8 / 9);
      });

      it('should handle bound variables as constants', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getPatternCost(F.createPattern(
          DF.variable('s'),
          DF.variable('p'),
          DF.variable('o'),
          DF.namedNode('ex:g'),
        ), new Set([ 's', 'o' ]))).toEqual(2 / 9);
      });

      it('should handle the predicate of a path as free if its variables are bound', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getPatternCost(F.createPath(
          DF.variable('s'),
          <any> {},
          DF.namedNode('ex:o'),
          DF.namedNode('ex:g'),
        ), new Set([ 's' ]))).toEqual(2 / 9);
      });
    });

    describe('getJoinTypes', () => {
      it('should handle equal patterns without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
        )).toEqual([
          JoinTypes.boundSS,
          JoinTypes.boundPP,
          JoinTypes.boundOO,
          JoinTypes.boundGG,
        ]);
      });

      it('should handle equal patterns with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:p'),
            DF.variable('ex:o'),
            DF.variable('ex:g'),
          ),
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:p'),
            DF.variable('ex:o'),
            DF.variable('ex:g'),
          ),
        )).toEqual([
          JoinTypes.unboundSS,
          JoinTypes.unboundPP,
          JoinTypes.unboundOO,
          JoinTypes.unboundGG,
        ]);
      });

      it('should handle patterns with every component equal without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
        )).toEqual([
          JoinTypes.boundSS,
          JoinTypes.boundSP,
          JoinTypes.boundSO,
          JoinTypes.boundSG,
          JoinTypes.boundPS,
          JoinTypes.boundPP,
          JoinTypes.boundPO,
          JoinTypes.boundPG,
          JoinTypes.boundOS,
          JoinTypes.boundOP,
          JoinTypes.boundOO,
          JoinTypes.boundOG,
          JoinTypes.boundGS,
          JoinTypes.boundGP,
          JoinTypes.boundGO,
          JoinTypes.boundGG,
        ]);
      });

      it('should handle patterns with every component equal with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
        )).toEqual([
          JoinTypes.unboundSS,
          JoinTypes.unboundSP,
          JoinTypes.unboundSO,
          JoinTypes.unboundSG,
          JoinTypes.unboundPS,
          JoinTypes.unboundPP,
          JoinTypes.unboundPO,
          JoinTypes.unboundPG,
          JoinTypes.unboundOS,
          JoinTypes.unboundOP,
          JoinTypes.unboundOO,
          JoinTypes.unboundOG,
          JoinTypes.unboundGS,
          JoinTypes.unboundGP,
          JoinTypes.unboundGO,
          JoinTypes.unboundGG,
        ]);
      });

      it('should handle patterns with some components equal with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:p1'),
            DF.variable('ex:s'),
            DF.variable('ex:g1'),
          ),
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:p2'),
            DF.variable('ex:s'),
            DF.variable('ex:g2'),
          ),
        )).toEqual([
          JoinTypes.unboundSS,
          JoinTypes.unboundSO,
          JoinTypes.unboundOS,
          JoinTypes.unboundOO,
        ]);
      });

      it('should handle equal components in path and pattern without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPath(
            DF.namedNode('ex:s'),
            <any> {},
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
        )).toEqual([
          JoinTypes.boundSS,
          JoinTypes.boundSP,
          JoinTypes.boundSO,
          JoinTypes.boundSG,
          JoinTypes.boundOS,
          JoinTypes.boundOP,
          JoinTypes.boundOO,
          JoinTypes.boundOG,
          JoinTypes.boundGS,
          JoinTypes.boundGP,
          JoinTypes.boundGO,
          JoinTypes.boundGG,
        ]);
      });

      it('should handle equal components in pattern and path without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
          F.createPath(
            DF.namedNode('ex:s'),
            <any> {},
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
        )).toEqual([
          JoinTypes.boundSS,
          JoinTypes.boundSO,
          JoinTypes.boundSG,
          JoinTypes.boundPS,
          JoinTypes.boundPO,
          JoinTypes.boundPG,
          JoinTypes.boundOS,
          JoinTypes.boundOO,
          JoinTypes.boundOG,
          JoinTypes.boundGS,
          JoinTypes.boundGO,
          JoinTypes.boundGG,
        ]);
      });

      it('should handle equal components in path and pattern with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPath(
            DF.variable('ex:s'),
            <any> {},
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
        )).toEqual([
          JoinTypes.unboundSS,
          JoinTypes.unboundSP,
          JoinTypes.unboundSO,
          JoinTypes.unboundSG,
          JoinTypes.unboundOS,
          JoinTypes.unboundOP,
          JoinTypes.unboundOO,
          JoinTypes.unboundOG,
          JoinTypes.unboundGS,
          JoinTypes.unboundGP,
          JoinTypes.unboundGO,
          JoinTypes.unboundGG,
        ]);
      });

      it('should handle equal components in pattern and path with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getJoinTypes(
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
          F.createPath(
            DF.variable('ex:s'),
            <any> {},
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
        )).toEqual([
          JoinTypes.unboundSS,
          JoinTypes.unboundSO,
          JoinTypes.unboundSG,
          JoinTypes.unboundPS,
          JoinTypes.unboundPO,
          JoinTypes.unboundPG,
          JoinTypes.unboundOS,
          JoinTypes.unboundOO,
          JoinTypes.unboundOG,
          JoinTypes.unboundGS,
          JoinTypes.unboundGO,
          JoinTypes.unboundGG,
        ]);
      });
    });

    describe('getOperationsPairwiseJoinCost', () => {
      it('should handle equal patterns without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
        )).toBe(1);
      });

      it('should handle equal patterns without variables with different predicates', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p1'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p2'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
        )).toEqual(1 - 12 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle equal patterns with variables with different predicates', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.variable('ex:s'),
            DF.namedNode('ex:p1'),
            DF.variable('ex:o'),
            DF.variable('ex:g'),
          ),
          F.createPattern(
            DF.variable('ex:s'),
            DF.namedNode('ex:p2'),
            DF.variable('ex:o'),
            DF.variable('ex:g'),
          ),
        )).toEqual(1 - 6 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle unequal patterns without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.namedNode('ex:s1'),
            DF.namedNode('ex:p1'),
            DF.namedNode('ex:o1'),
            DF.namedNode('ex:g1'),
          ),
          F.createPattern(
            DF.namedNode('ex:s2'),
            DF.namedNode('ex:p2'),
            DF.namedNode('ex:o2'),
            DF.namedNode('ex:g2'),
          ),
        )).toBe(1);
      });

      it('should handle unequal patterns with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.namedNode('ex:s1'),
            DF.namedNode('ex:p1'),
            DF.namedNode('ex:o1'),
            DF.namedNode('ex:g1'),
          ),
          F.createPattern(
            DF.namedNode('ex:s2'),
            DF.namedNode('ex:p2'),
            DF.namedNode('ex:o2'),
            DF.namedNode('ex:g2'),
          ),
        )).toBe(1);
      });

      it('should handle overlapping patterns without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.namedNode('ex:s1'),
            DF.namedNode('ex:p1'),
            DF.namedNode('ex:o1'),
            DF.namedNode('ex:g1'),
          ),
          F.createPattern(
            DF.namedNode('ex:s1'),
            DF.namedNode('ex:p2'),
            DF.namedNode('ex:o1'),
            DF.namedNode('ex:g2'),
          ),
        )).toEqual(1 - 6 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle overlapping patterns with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.variable('ex:s1'),
            DF.namedNode('ex:p1'),
            DF.variable('ex:o1'),
            DF.namedNode('ex:g1'),
          ),
          F.createPattern(
            DF.variable('ex:s1'),
            DF.namedNode('ex:p2'),
            DF.variable('ex:o1'),
            DF.namedNode('ex:g2'),
          ),
        )).toEqual(1 - 3 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle maximally equal patterns without variables with different predicates', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p1'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p2'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
        )).toEqual(1 - 40 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle maximally equal patterns with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
        )).toEqual(1 - 41 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle mixed patterns', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.variable('s'),
            DF.namedNode('ex:p1'),
            DF.namedNode('ex:o1'),
            DF.namedNode('ex:g'),
          ),
          F.createPattern(
            DF.variable('s'),
            DF.namedNode('ex:p2'),
            DF.variable('o'),
            DF.namedNode('ex:g'),
          ),
        )).toEqual(1 - 8 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle only predicates matching with all components', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsPairwiseJoinCost(
          F.createPattern(
            DF.namedNode('ex:s1'),
            DF.namedNode('ex:s2'),
            DF.namedNode('ex:s1'),
            DF.namedNode('ex:s1'),
          ),
          F.createPattern(
            DF.namedNode('ex:s2'),
            DF.namedNode('ex:s1'),
            DF.namedNode('ex:s2'),
            DF.namedNode('ex:s2'),
          ),
        )).toEqual(1 - 36 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });
    });

    describe('getOperationsJoinCost', () => {
      it('should handle equal patterns without variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
        ])).toEqual(1 / 9 / 9);
      });

      it('should handle equal patterns with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:p'),
            DF.variable('ex:o'),
            DF.variable('ex:g'),
          ),
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:p'),
            DF.variable('ex:o'),
            DF.variable('ex:g'),
          ),
        ])).toEqual(1 - 9 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle maximally equal patterns without variables with different predicates', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p1'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p2'),
            DF.namedNode('ex:s'),
            DF.namedNode('ex:s'),
          ),
        ])).toEqual((1 - 40 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST) * (1 / 9) * (1 / 9));
      });

      it('should handle maximally equal patterns with variables', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
          F.createPattern(
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
            DF.variable('ex:s'),
          ),
        ])).toEqual(1 - 41 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST);
      });

      it('should handle mixed patterns', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createPattern(
            DF.variable('s'),
            DF.namedNode('ex:p1'),
            DF.namedNode('ex:o1'),
            DF.namedNode('ex:g'),
          ),
          F.createPattern(
            DF.variable('s'),
            DF.namedNode('ex:p2'),
            DF.variable('o'),
            DF.namedNode('ex:g'),
          ),
        ])).toEqual((1 - 8 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST) * (5 / 9) * (7 / 9));
      });

      it('should handle patterns and paths in BGPs', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createBgp([
            F.createPattern(
              DF.namedNode('ex:s'),
              DF.namedNode('ex:p'),
              DF.namedNode('ex:o'),
              DF.namedNode('ex:g'),
            ),
          ]),
          F.createPath(
            DF.namedNode('ex:s'),
            F.createNps([ DF.namedNode('ex:p') ]),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
        ])).toEqual((1 - 12 / ActorRdfJoinSelectivityVariableCounting.MAX_PAIRWISE_COST) * (1 / 9) * (2 / 9));
      });

      it('should count copies of patterns that only differ in metadata once within an operation', async() => {
        const pattern1 = (source: string): Algebra.Pattern => Object.assign(F.createPattern(
          DF.variable('s'),
          DF.namedNode('ex:p1'),
          DF.namedNode('ex:o1'),
          DF.namedNode('ex:g'),
        ), { metadata: { source }});
        const pattern2 = (source: string): Algebra.Pattern => Object.assign(F.createPattern(
          DF.variable('s'),
          DF.namedNode('ex:p2'),
          DF.variable('o'),
          DF.namedNode('ex:g'),
        ), { metadata: { source }});
        const sources = [ 'a', 'b', 'c' ];
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createUnion(sources.map(pattern1)),
          F.createUnion(sources.map(pattern2)),
        ])).toEqual(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          pattern1('a'),
          pattern2('a'),
        ]));
      });

      it('should count copies of paths that only differ in metadata once within an operation', async() => {
        const path = (source: string): Algebra.Path => Object.assign(F.createPath(
          DF.variable('s'),
          F.createNps([ DF.namedNode('ex:p1') ]),
          DF.namedNode('ex:o1'),
          DF.namedNode('ex:g'),
        ), { metadata: { source }});
        const pattern = F.createPattern(
          DF.variable('s'),
          DF.namedNode('ex:p2'),
          DF.variable('o'),
          DF.namedNode('ex:g'),
        );
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createUnion([ path('a'), path('b') ]),
          pattern,
        ])).toEqual(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          path('a'),
          pattern,
        ]));
      });

      it('should count distinct patterns within an operation separately', async() => {
        const pattern1 = F.createPattern(
          DF.variable('s'),
          DF.namedNode('ex:p1'),
          DF.namedNode('ex:o1'),
          DF.namedNode('ex:g'),
        );
        const pattern2 = F.createPattern(
          DF.variable('s'),
          DF.namedNode('ex:p2'),
          DF.variable('o'),
          DF.namedNode('ex:g'),
        );
        const pattern3 = F.createPattern(
          DF.variable('o'),
          DF.namedNode('ex:p3'),
          DF.variable('x'),
          DF.namedNode('ex:g'),
        );
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createUnion([ pattern1, pattern2 ]),
          pattern3,
        ])).toEqual(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          pattern1,
          pattern2,
          pattern3,
        ]));
      });

      it('should count equal patterns in different operations separately', async() => {
        const pattern = (source: string): Algebra.Pattern => Object.assign(F.createPattern(
          DF.variable('s'),
          DF.namedNode('ex:p'),
          DF.variable('o'),
          DF.namedNode('ex:g'),
        ), { metadata: { source }});
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createUnion([ pattern('a'), pattern('b') ]),
          F.createUnion([ pattern('a'), pattern('b') ]),
        ])).toEqual(7 / 9 * (7 / 9));
      });

      it('should handle non-quad-patterns', async() => {
        expect(ActorRdfJoinSelectivityVariableCounting.getOperationsJoinCost([
          F.createPattern(
            DF.namedNode('ex:s'),
            DF.namedNode('ex:p'),
            DF.namedNode('ex:o'),
            DF.namedNode('ex:g'),
          ),
          F.createValues(
            [
              DF.variable('s'),
              DF.variable('p'),
            ],
            [
              {
                s: DF.namedNode('ex:s'),
              },
            ],
          ),
        ])).toBe(1);
      });
    });

    describe('run', () => {
      it('should handle zero entries', async() => {
        await expect(actor.run({
          entries: [],
          context,
        })).resolves.toEqual({ selectivity: 1 });
      });

      it('should handle one entry', async() => {
        await expect(actor.run({
          entries: [
            {
              output: <any> {},
              operation: F.createPattern(
                DF.namedNode('ex:s'),
                DF.namedNode('ex:p'),
                DF.namedNode('ex:o'),
                DF.namedNode('ex:g'),
              ),
            },
          ],
          context,
        })).resolves.toEqual({ selectivity: 1 });
      });

      it('should produce sensible rounded selectivities', async() => {
        await expect(runCompact(
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p2'), DF.variable('o'), DF.namedNode('ex:g')),
        )).resolves.toBe(`0.390`);

        await expect(runCompact(
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.namedNode('ex:g')),
        )).resolves.toBe(`0.279`);

        await expect(runCompact(
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p2'), DF.variable('o'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s2'), DF.namedNode('ex:p3'), DF.variable('o'), DF.namedNode('ex:g')),
        )).resolves.toBe(`0.307`);

        await expect(runCompact(
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p2'), DF.variable('o'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s2'), DF.namedNode('ex:p3'), DF.variable('o'), DF.namedNode('ex:g2')),
        )).resolves.toBe(`0.324`);

        await expect(runCompact(
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p1'), DF.variable('o1'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p2'), DF.variable('o2'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p3'), DF.variable('o3'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p4'), DF.variable('o4'), DF.namedNode('ex:g')),
        )).resolves.toBe(`0.330`);

        await expect(runCompact(
          F.createPattern(DF.variable('s1'), DF.namedNode('ex:p1'), DF.variable('o1'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s1'), DF.namedNode('ex:p2'), DF.variable('o2'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s2'), DF.namedNode('ex:p3'), DF.variable('o3'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s2'), DF.namedNode('ex:p4'), DF.variable('o4'), DF.namedNode('ex:g')),
        )).resolves.toBe(`0.336`);

        await expect(runCompact(
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p2'), DF.variable('o2'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p3'), DF.namedNode('ex:o3'), DF.namedNode('ex:g')),
          F.createPattern(DF.variable('s'), DF.namedNode('ex:p4'), DF.variable('o4'), DF.namedNode('ex:g')),
        )).resolves.toBe(`0.168`);
      });
    });

    async function runCompact(...operations: Algebra.Operation[]): Promise<string> {
      const { selectivity } = await actor.run({
        entries: operations.map(operation => ({
          output: <any> {},
          operation,
        })),
        context,
      });
      return selectivity.toFixed(3);
    }
  });
});
