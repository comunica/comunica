import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { FragmentSelectorShape, IQuerySourceWrapper, IServiceExecutor } from '@comunica/types';
import { Algebra, AlgebraFactory, TypesComunica } from '@comunica/utils-algebra';
import { makeNamedAggregate } from '@comunica/utils-jest';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import {
  doesShapeAcceptOperation,
  doesShapeAcceptOperationInContext,
  getSourceSelectorShape,
  passFullOperationToSource,
  removeShapeFlag,
  removeShapeFlags,
} from '../lib/FragmentSelectorShapes';

const AF = new AlgebraFactory();
const DF = new DataFactory();
const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
const extensionFunctionFilter = AF.createFilter(pattern, AF.createNamedExpression(DF.namedNode('ex:f'), []));

// Shape for QuerySourceSparql
const SHAPE_SPARQL_1_1: FragmentSelectorShape = {
  type: 'conjunction',
  children: [
    {
      type: 'disjunction',
      children: [
        {
          type: 'operation',
          operation: { operationType: 'wildcard' },
          joinBindings: true,
        },
      ],
    },
    {
      type: 'negation',
      child: {
        type: 'operation',
        operation: { operationType: 'type', type: Algebra.Types.DISTINCT },
        children: [
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.CONSTRUCT },
            children: [
              {
                type: 'operation',
                operation: { operationType: 'wildcard' },
                joinBindings: true,
              },
            ],
          },
        ],
      },
    },
  ],
};

// Shape for QuerySourceRdfJs (with all disjunctions enabled: indexNodes=true, indexDistinctTerms=true)
const SHAPE_RDFJS: FragmentSelectorShape = {
  type: 'disjunction',
  children: [
    {
      type: 'operation',
      operation: {
        operationType: 'pattern',
        pattern: AF.createPattern(
          AF.dataFactory.variable!('s'),
          AF.dataFactory.variable!('p'),
          AF.dataFactory.variable!('o'),
        ),
      },
      variablesOptional: [
        AF.dataFactory.variable!('s'),
        AF.dataFactory.variable!('p'),
        AF.dataFactory.variable!('o'),
      ],
    },
    {
      type: 'operation',
      operation: { operationType: 'type', type: TypesComunica.NODES },
    },
    {
      type: 'operation',
      operation: { operationType: 'type', type: TypesComunica.DISTINCT_TERMS },
    },
  ],
};

describe('FragmentSelectorShapes', () => {
  describe('#doesShapeAcceptOperation', () => {
    it('should accept equal operations with pattern type', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'pattern',
          pattern: AF.createNop(),
        },
      }, AF.createNop())).toBeTruthy();
    });

    it('should not accept unequal operations with pattern type', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'pattern',
          pattern: AF.createNop(),
        },
      }, AF.createUnion([]))).toBeFalsy();
    });

    it('should accept equal operations with type type', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop())).toBeTruthy();
    });

    it('should not accept equal operations with type type and unequal children', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: { operationType: 'type', type: Algebra.Types.DISTINCT },
        children: [
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.CONSTRUCT },
          },
        ],
      }, AF.createDistinct(AF.createProject(AF.createNop(), [])))).toBeFalsy();
    });

    it('should accept equal operations with type type and children', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: { operationType: 'type', type: Algebra.Types.DISTINCT },
        children: [
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.CONSTRUCT },
            children: [
              {
                type: 'operation',
                operation: { operationType: 'wildcard' },
                joinBindings: true,
              },
            ],
          },
        ],
      }, AF.createDistinct(AF.createConstruct(AF.createNop(), [])))).toBeTruthy();
    });

    it('should accept all operations with type wildcard', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'wildcard',
        },
      }, AF.createNop())).toBeTruthy();
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'wildcard',
        },
      }, AF.createBgp([]))).toBeTruthy();
    });

    describe('with internal operations', () => {
      let nodes: Algebra.Nodes;
      let distinctTerms: Algebra.DistinctTerms;

      beforeAll(() => {
        nodes = AF.createNodes(AF.dataFactory.defaultGraph(), AF.dataFactory.variable!('s'));
        distinctTerms = AF.createDistinctTerms([ AF.dataFactory.variable!('s') ], { s: 'subject' });
      });

      it('should not accept them with type wildcard', () => {
        const shape: FragmentSelectorShape = {
          type: 'operation',
          operation: { operationType: 'wildcard' },
        };
        expect(doesShapeAcceptOperation(shape, nodes)).toBeFalsy();
        expect(doesShapeAcceptOperation(shape, distinctTerms)).toBeFalsy();
        expect(doesShapeAcceptOperation(shape, nodes, { wildcardAcceptAllExtensionFunctions: true })).toBeFalsy();
        expect(doesShapeAcceptOperation(SHAPE_SPARQL_1_1, distinctTerms)).toBeFalsy();
      });

      it('should only accept the ones that are listed next to a wildcard', () => {
        const shape: FragmentSelectorShape = {
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: { operationType: 'wildcard' },
            },
            {
              type: 'operation',
              operation: { operationType: 'type', type: TypesComunica.NODES },
            },
          ],
        };
        expect(doesShapeAcceptOperation(shape, nodes)).toBeTruthy();
        expect(doesShapeAcceptOperation(shape, distinctTerms)).toBeFalsy();
      });
    });

    describe('with extension aggregates', () => {
      const shape: FragmentSelectorShape = {
        type: 'operation',
        operation: { operationType: 'wildcard' },
      };
      const group = AF.createProject(AF.createGroup(AF.createBgp([]), [], [
        makeNamedAggregate('http://example.org/median', [ AF.createTermExpression(DF.variable('o')) ]),
      ]), []);

      it('should not accept them with type wildcard', () => {
        expect(doesShapeAcceptOperation(shape, group)).toBeFalsy();
      });

      it('should accept them with type wildcard if all extension functions are accepted', () => {
        expect(doesShapeAcceptOperation(shape, group, { wildcardAcceptAllExtensionFunctions: true })).toBeTruthy();
      });

      it('should accept them with type wildcard if they are supported as extension functions', () => {
        expect(doesShapeAcceptOperation({
          type: 'disjunction',
          children: [
            shape,
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'http://example.org/median' ],
              },
            },
          ],
        }, group)).toBeTruthy();
      });
    });

    it('should not accept unequal operations with type type', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createUnion([]))).toBeFalsy();
    });

    it('should accept valid conjunction', () => {
      expect(doesShapeAcceptOperation({
        type: 'conjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.NOP,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.NOP,
            },
          },
        ],
      }, AF.createNop())).toBeTruthy();
    });

    it('should not accept invalid conjunction', () => {
      expect(doesShapeAcceptOperation({
        type: 'conjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.NOP,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.UNION,
            },
          },
        ],
      }, AF.createUnion([]))).toBeFalsy();
    });

    it('should accept valid disjunction', () => {
      expect(doesShapeAcceptOperation({
        type: 'disjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.NOP,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.NOP,
            },
          },
        ],
      }, AF.createNop())).toBeTruthy();
      expect(doesShapeAcceptOperation({
        type: 'disjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.NOP,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.UNION,
            },
          },
        ],
      }, AF.createUnion([]))).toBeTruthy();
    });

    it('should not accept invalid disjunction', () => {
      expect(doesShapeAcceptOperation({
        type: 'disjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.NOP,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.BGP,
            },
          },
        ],
      }, AF.createUnion([]))).toBeFalsy();
    });

    describe('for a large disjunction', () => {
      const shape: FragmentSelectorShape = {
        type: 'disjunction',
        children: [
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.PROJECT },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.PATTERN },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.SLICE },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.BGP },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.JOIN },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.EXTEND },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.UNION },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.VALUES },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.FILTER },
          },
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.LEFT_JOIN },
          },
        ],
      };

      it('should not accept property paths', () => {
        expect(doesShapeAcceptOperation(shape, AF.createPath(
          <any> undefined,
          <any> undefined,
          <any> undefined,
        ))).toBeFalsy();
      });

      it('should not accept property paths in a join', () => {
        expect(doesShapeAcceptOperation(shape, AF.createJoin([
          AF.createPath(
            <any> undefined,
            <any> undefined,
            <any> undefined,
          ),
          AF.createPath(
            <any> undefined,
            <any> undefined,
            <any> undefined,
          ),
        ]))).toBeFalsy();
      });

      it('should not accept property paths in a join in a projection', () => {
        expect(doesShapeAcceptOperation(shape, AF.createProject(
          AF.createJoin([
            AF.createPath(
              <any> undefined,
              <any> undefined,
              <any> undefined,
            ),
            AF.createPath(
              <any> undefined,
              <any> undefined,
              <any> undefined,
            ),
          ]),
          [],
        ))).toBeFalsy();
      });

      it('should accept property paths', () => {
        expect(doesShapeAcceptOperation(shape, AF.createPattern(
          <any> undefined,
          <any> undefined,
          <any> undefined,
        ))).toBeTruthy();
      });

      it('should accept property paths in a join', () => {
        expect(doesShapeAcceptOperation(shape, AF.createJoin([
          AF.createPattern(
            <any> undefined,
            <any> undefined,
            <any> undefined,
          ),
          AF.createPattern(
            <any> undefined,
            <any> undefined,
            <any> undefined,
          ),
        ]))).toBeTruthy();
      });
    });

    it('should accept valid negation', () => {
      expect(doesShapeAcceptOperation({
        type: 'negation',
        child: {
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.NOP,
          },
        },
      }, AF.createUnion([]))).toBeTruthy();

      expect(doesShapeAcceptOperation({
        type: 'negation',
        child: {
          type: 'operation',
          operation: { operationType: 'type', type: Algebra.Types.DISTINCT },
          children: [
            {
              type: 'operation',
              operation: { operationType: 'type', type: Algebra.Types.CONSTRUCT },
            },
          ],
        },
      }, AF.createDistinct(AF.createProject(AF.createNop(), [])))).toBeTruthy();
    });

    it('should not accept invalid negation', () => {
      expect(doesShapeAcceptOperation({
        type: 'negation',
        child: {
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.NOP,
          },
        },
      }, AF.createNop())).toBeFalsy();

      expect(doesShapeAcceptOperation({
        type: 'negation',
        child: {
          type: 'operation',
          operation: { operationType: 'type', type: Algebra.Types.DISTINCT },
          children: [
            {
              type: 'operation',
              operation: { operationType: 'type', type: Algebra.Types.CONSTRUCT },
              children: [
                {
                  type: 'operation',
                  operation: { operationType: 'wildcard' },
                  joinBindings: true,
                },
              ],
            },
          ],
        },
      }, AF.createDistinct(AF.createConstruct(AF.createNop(), [])))).toBeFalsy();
    });

    it('should accept valid arity', () => {
      expect(doesShapeAcceptOperation({
        type: 'arity',
        child: {
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.NOP,
          },
        },
      }, AF.createNop())).toBeTruthy();
    });

    it('should not accept invalid arity', () => {
      expect(doesShapeAcceptOperation({
        type: 'arity',
        child: {
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.NOP,
          },
        },
      }, AF.createUnion([]))).toBeFalsy();
    });

    it('should accept valid joinBindings', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        joinBindings: true,
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { joinBindings: true })).toBeTruthy();
    });

    it('should not accept invalid joinBindings', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { joinBindings: true })).toBeFalsy();
    });

    it('should accept valid filterBindings', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        filterBindings: true,
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { filterBindings: true })).toBeTruthy();
    });

    it('should not accept invalid filterBindings', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { filterBindings: true })).toBeFalsy();
    });

    it('should accept valid synchronous', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        synchronous: true,
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { synchronous: true })).toBeTruthy();
    });

    it('should not accept invalid synchronous', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { synchronous: true })).toBeFalsy();
    });

    it('should accept valid batch', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        batch: true,
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { batch: true })).toBeTruthy();
    });

    it('should not accept invalid batch', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        synchronous: true,
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { batch: true })).toBeFalsy();
    });

    it('should accept valid encodedTerms', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        encodedTerms: true,
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { encodedTerms: true })).toBeTruthy();
    });

    it('should not accept invalid encodedTerms', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        batch: true,
        operation: {
          operationType: 'type',
          type: Algebra.Types.NOP,
        },
      }, AF.createNop(), { encodedTerms: true })).toBeFalsy();
    });

    it('should not accept shapes with unsupported sub-operations', () => {
      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.BGP,
        },
        children: [
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.NOP },
          },
        ],
      }, AF.createBgp([
        AF.createPattern(undefined!, undefined!, undefined!),
      ]))).toBeFalsy();

      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.JOIN,
        },
        children: [
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.NOP },
          },
        ],
      }, AF.createJoin([
        AF.createPattern(undefined!, undefined!, undefined!),
      ]))).toBeFalsy();

      expect(doesShapeAcceptOperation({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.FILTER,
        },
        children: [
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.NOP },
          },
        ],
      }, AF.createFilter(
        AF.createPattern(undefined!, undefined!, undefined!),
        undefined!,
      ))).toBeFalsy();

      expect(doesShapeAcceptOperation(
        SHAPE_SPARQL_1_1,
        AF.createDistinct(AF.createConstruct(AF.createNop(), [])),
      )).toBeFalsy();
    });

    it('should accept shapes with supported sub-operations', () => {
      expect(doesShapeAcceptOperation({
        type: 'disjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.BGP,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.PATTERN,
            },
          },
        ],
      }, AF.createBgp([
        AF.createPattern(undefined!, undefined!, undefined!),
      ]))).toBeTruthy();

      expect(doesShapeAcceptOperation({
        // Shape for QuerySourceSparql
        type: 'disjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.JOIN,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.PATTERN,
            },
          },
        ],
      }, AF.createJoin([
        AF.createPattern(undefined!, undefined!, undefined!),
      ]))).toBeTruthy();

      expect(doesShapeAcceptOperation({
        type: 'disjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.FILTER,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.PATTERN,
            },
          },
        ],
      }, AF.createFilter(
        AF.createPattern(undefined!, undefined!, undefined!),
        undefined!,
      ))).toBeTruthy();

      expect(doesShapeAcceptOperation(
        SHAPE_SPARQL_1_1,
        AF.createDistinct(AF.createProject(AF.createNop(), [])),
      )).toBeTruthy();

      expect(doesShapeAcceptOperation(
        SHAPE_SPARQL_1_1,
        AF.createProject(AF.createBgp([ <any>AF.createNop() ]), []),
      )).toBeTruthy();
    });

    describe('with extension function operations', () => {
      let extensionFunctionExpression: Algebra.NamedExpression;
      let operationWithextensionFunctionExpression: Algebra.Join;

      beforeAll(() => {
        extensionFunctionExpression = AF.createNamedExpression(<RDF.NamedNode> { value: 'mock1' }, []);
        operationWithextensionFunctionExpression = AF.createJoin([
          AF.createNop(),
          extensionFunctionExpression,
        ]);
      });

      it('operation type with a compatible extension function operation should accept', () => {
        expect(doesShapeAcceptOperation({
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.EXPRESSION,
            extensionFunctions: [ 'mock1' ],
          },
          joinBindings: true,
        }, extensionFunctionExpression)).toBeTruthy();
      });

      it('operation type with a non-compatible extension function operation should not accept', () => {
        expect(doesShapeAcceptOperation({
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.EXPRESSION,
            extensionFunctions: [ 'mock2' ],
          },
          joinBindings: true,
        }, extensionFunctionExpression)).toBeFalsy();
      });

      it('operation type with a non-compatible extension function operation child should not accept', () => {
        expect(doesShapeAcceptOperation({
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.EXPRESSION,
            extensionFunctions: [ 'mock2' ],
          },
          joinBindings: true,
        }, operationWithextensionFunctionExpression)).toBeFalsy();
      });

      it(`disjunction with a non-compatible extension function operation not should accept`, () => {
        expect(doesShapeAcceptOperation({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock2' ],
              },
              joinBindings: true,
            },
            {
              type: 'operation',
              operation: { operationType: 'wildcard' },
            },
          ],
        }, extensionFunctionExpression)).toBeFalsy();
      });

      it(`disjunction with a non-compatible extension function operation child should not accept`, () => {
        expect(doesShapeAcceptOperation({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock2' ],
              },
              joinBindings: true,
            },
            {
              type: 'operation',
              operation: { operationType: 'wildcard' },
            },
          ],
        }, operationWithextensionFunctionExpression)).toBeFalsy();
      });

      it(`disjunction with a non-compatible extension function operation should accept if wildcardAcceptAllExtensionFunctions`, () => {
        expect(doesShapeAcceptOperation({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock2' ],
              },
              joinBindings: true,
            },
            {
              type: 'operation',
              operation: { operationType: 'wildcard' },
            },
          ],
        }, extensionFunctionExpression, { wildcardAcceptAllExtensionFunctions: true })).toBeTruthy();
      });

      it(`disjunction with a non-compatible extension function operation child should accept if wildcardAcceptAllExtensionFunctions`, () => {
        expect(doesShapeAcceptOperation({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock2' ],
              },
              joinBindings: true,
            },
            {
              type: 'operation',
              operation: { operationType: 'wildcard' },
            },
          ],
        }, operationWithextensionFunctionExpression, { wildcardAcceptAllExtensionFunctions: true })).toBeTruthy();
      });

      it('operation type with a NOP operation should not accept, but also not throw an error', () => {
        expect(doesShapeAcceptOperation({
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.EXPRESSION,
            extensionFunctions: [ 'mock1' ],
          },
          joinBindings: true,
        }, AF.createNop())).toBeFalsy();
      });

      it('operation type with a wildcard operation should should not accept', () => {
        expect(doesShapeAcceptOperation({
          type: 'operation',
          operation: { operationType: 'wildcard' },
          joinBindings: true,
        }, extensionFunctionExpression)).toBeFalsy();
      });

      it('should accept when the expression is contained within a different expression and it\'s compatible', () => {
        expect(doesShapeAcceptOperation({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock1' ],
              },
              joinBindings: true,
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.FILTER,
              },
            },
          ],
        }, <Algebra.Filter> <any> {
          expression: extensionFunctionExpression,
          type: Algebra.Types.FILTER,
        })).toBeTruthy();
      });

      // eslint-disable-next-line max-len
      it('should not accept when the expression is contained within a different expression and it\'s not compatible', () => {
        expect(doesShapeAcceptOperation({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock2' ],
              },
              joinBindings: true,
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.FILTER,
              },
            },
          ],
        }, <Algebra.Filter> <any> {
          expression: extensionFunctionExpression,
          type: Algebra.Types.FILTER,
        })).toBeFalsy();
      });

      // eslint-disable-next-line max-len
      it('conjunction type with two extension function operations, of which one is compatible, should should not accept', () => {
        expect(doesShapeAcceptOperation({
          type: 'conjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock1' ],
              },
              joinBindings: true,
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock2' ],
              },
              joinBindings: true,
            },
          ],
        }, extensionFunctionExpression)).toBeFalsy();
      });

      // eslint-disable-next-line max-len
      it('disjunction type with two extension function operations, of which one is compatible, should should accept', () => {
        expect(doesShapeAcceptOperation({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock1' ],
              },
              joinBindings: true,
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.EXPRESSION,
                extensionFunctions: [ 'mock2' ],
              },
              joinBindings: true,
            },
          ],
        }, extensionFunctionExpression)).toBeTruthy();
      });

      it('arity type with a compatible extension function operation should should accept', () => {
        expect(doesShapeAcceptOperation({
          type: 'arity',
          child: {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: Algebra.Types.EXPRESSION,
              extensionFunctions: [ 'mock1' ],
            },
            joinBindings: true,
          },
        }, extensionFunctionExpression)).toBeTruthy();
      });
    });

    describe('for QuerySourceRdfJs shape (all disjunctions enabled)', () => {
      it('should not accept a complex CONSTRUCT query', () => {
        const DF = AF.dataFactory;

        // Variables
        const vS = DF.variable!('s');
        const vP = DF.variable!('p');
        const vO = DF.variable!('o');
        const vDataset = DF.variable!('dataset');
        const vPublisher = DF.variable!('publisher');
        const vLic = DF.variable!('lic');
        const vLicense = DF.variable!('license');
        const vFoafType = DF.variable!('foafType');
        const vPublisherName = DF.variable!('publisher_name');
        const vN1 = DF.variable!('n1');
        const vN2 = DF.variable!('n2');
        const vN3 = DF.variable!('n3');
        const vCreator = DF.variable!('creator');
        const vCreatorName = DF.variable!('creator_name');
        const vAr = DF.variable!('ar');
        const vAccessRights = DF.variable!('accessRights');
        const vAp = DF.variable!('ap');
        const vThemeDefault = DF.variable!('themeDefault');
        const vUnbound = DF.variable!('unbound');

        // Named nodes (prefixes: dcat, dct, foaf, ex)
        const RDF_TYPE = DF.namedNode('http://www.w3.org/1999/02/22-rdf-syntax-ns#type');
        const DCAT_DATASET = DF.namedNode('http://www.w3.org/ns/dcat#Dataset');
        const DCT_PUBLISHER = DF.namedNode('http://purl.org/dc/terms/publisher');
        const DCT_LICENSE = DF.namedNode('http://purl.org/dc/terms/license');
        const FOAF_NAME = DF.namedNode('http://xmlns.com/foaf/0.1/name');
        const FOAF_NICK = DF.namedNode('http://xmlns.com/foaf/0.1/nick');
        const DCT_IDENTIFIER = DF.namedNode('http://purl.org/dc/terms/identifier');
        const DCT_DESCRIPTION = DF.namedNode('http://purl.org/dc/terms/description');
        const FOAF_ORGANIZATION = DF.namedNode('http://xmlns.com/foaf/0.1/Organization');
        const FOAF_PERSON = DF.namedNode('http://xmlns.com/foaf/0.1/Person');
        const DCT_ACCESS_RIGHTS = DF.namedNode('http://purl.org/dc/terms/accessRights');
        const DCT_ACCRUAL_PERIODICITY = DF.namedNode('http://purl.org/dc/terms/accrualPeriodicity');
        const EX_PUBLIC = DF.namedNode('http://example.com/public');
        const EX_THEME = DF.namedNode('http://example.com/theme');

        /**
         * Algebra for:
         *   PREFIX dcat: <http://www.w3.org/ns/dcat#>
         *   PREFIX dct:  <http://purl.org/dc/terms/>
         *   PREFIX foaf: <http://xmlns.com/foaf/0.1/>
         *
         *   CONSTRUCT { ?s ?p ?o } WHERE {
         *     SELECT * WHERE {
         *       {
         *         ?dataset a dcat:Dataset ;
         *           dct:publisher ?publisher .
         *
         *         OPTIONAL { ?dataset dct:license ?lic }
         *         BIND(COALESCE(?lic, ?unbound) AS ?license)
         *
         *         ?publisher a ?foafType ;
         *           foaf:name ?publisher_name .
         *         OPTIONAL { ?publisher foaf:nick       ?n1 }
         *         OPTIONAL { ?publisher dct:identifier  ?n2 }
         *         OPTIONAL { ?publisher dct:description ?n3 }
         *
         *         OPTIONAL {
         *           ?creator a ?foafType ;
         *             foaf:name ?creator_name .
         *         }
         *
         *         VALUES ?foafType { foaf:Organization foaf:Person }
         *
         *         OPTIONAL { ?dataset dct:accessRights ?ar }
         *         BIND(COALESCE(?ar, <http://example.com/public>) AS ?accessRights)
         *         OPTIONAL { ?dataset dct:accrualPeriodicity ?ap }
         *         BIND(<http://example.com/theme> AS ?themeDefault)
         *       }
         *     }
         *     LIMIT 1
         *   }
         */

        // Step 1: ?dataset a dcat:Dataset ; dct:publisher ?publisher .
        const step1 = AF.createBgp([
          AF.createPattern(vDataset, RDF_TYPE, DCAT_DATASET),
          AF.createPattern(vDataset, DCT_PUBLISHER, vPublisher),
        ]);

        // Step 2: OPTIONAL { ?dataset dct:license ?lic }
        const step2 = AF.createLeftJoin(
          step1,
          AF.createBgp([ AF.createPattern(vDataset, DCT_LICENSE, vLic) ]),
        );

        // Step 3: BIND(COALESCE(?lic, ?unbound) AS ?license)
        const step3 = AF.createExtend(
          step2,
          vLicense,
          AF.createOperatorExpression('coalesce', [
            AF.createTermExpression(vLic),
            AF.createTermExpression(vUnbound),
          ]),
        );

        // Step 4: ?publisher a ?foafType ; foaf:name ?publisher_name .
        const step4 = AF.createJoin([
          step3,
          AF.createBgp([
            AF.createPattern(vPublisher, RDF_TYPE, vFoafType),
            AF.createPattern(vPublisher, FOAF_NAME, vPublisherName),
          ]),
        ]);

        // Step 5: OPTIONAL { ?publisher foaf:nick ?n1 }
        const step5 = AF.createLeftJoin(
          step4,
          AF.createBgp([ AF.createPattern(vPublisher, FOAF_NICK, vN1) ]),
        );

        // Step 6: OPTIONAL { ?publisher dct:identifier ?n2 }
        const step6 = AF.createLeftJoin(
          step5,
          AF.createBgp([ AF.createPattern(vPublisher, DCT_IDENTIFIER, vN2) ]),
        );

        // Step 7: OPTIONAL { ?publisher dct:description ?n3 }
        const step7 = AF.createLeftJoin(
          step6,
          AF.createBgp([ AF.createPattern(vPublisher, DCT_DESCRIPTION, vN3) ]),
        );

        // Step 8: OPTIONAL { ?creator a ?foafType ; foaf:name ?creator_name . }
        const step8 = AF.createLeftJoin(
          step7,
          AF.createBgp([
            AF.createPattern(vCreator, RDF_TYPE, vFoafType),
            AF.createPattern(vCreator, FOAF_NAME, vCreatorName),
          ]),
        );

        // Step 9: VALUES ?foafType { foaf:Organization foaf:Person }
        const step9 = AF.createJoin([
          step8,
          AF.createValues(
            [ vFoafType ],
            [{ foafType: FOAF_ORGANIZATION }, { foafType: FOAF_PERSON }],
          ),
        ]);

        // Step 10: OPTIONAL { ?dataset dct:accessRights ?ar }
        const step10 = AF.createLeftJoin(
          step9,
          AF.createBgp([ AF.createPattern(vDataset, DCT_ACCESS_RIGHTS, vAr) ]),
        );

        // Step 11: BIND(COALESCE(?ar, <http://example.com/public>) AS ?accessRights)
        const step11 = AF.createExtend(
          step10,
          vAccessRights,
          AF.createOperatorExpression('coalesce', [
            AF.createTermExpression(vAr),
            AF.createTermExpression(EX_PUBLIC),
          ]),
        );

        // Step 12: OPTIONAL { ?dataset dct:accrualPeriodicity ?ap }
        const step12 = AF.createLeftJoin(
          step11,
          AF.createBgp([ AF.createPattern(vDataset, DCT_ACCRUAL_PERIODICITY, vAp) ]),
        );

        // Step 13: BIND(<http://example.com/theme> AS ?themeDefault)
        const step13 = AF.createExtend(
          step12,
          vThemeDefault,
          AF.createTermExpression(EX_THEME),
        );

        // SELECT * WHERE { ... } LIMIT 1
        const innerSelect = AF.createSlice(
          AF.createProject(step13, [
            vDataset,
            vPublisher,
            vLic,
            vLicense,
            vFoafType,
            vPublisherName,
            vN1,
            vN2,
            vN3,
            vCreator,
            vCreatorName,
            vAr,
            vAccessRights,
            vAp,
            vThemeDefault,
          ]),
          0,
          1,
        );

        // CONSTRUCT { ?s ?p ?o } WHERE { SELECT * ... LIMIT 1 }
        const construct = AF.createConstruct(
          innerSelect,
          [ AF.createPattern(vS, vP, vO) ],
        );

        expect(doesShapeAcceptOperation(SHAPE_RDFJS, construct)).toBeFalsy();
      });
    });
  });

  describe('#removeShapeFlag', () => {
    const plain: FragmentSelectorShape = { type: 'operation', operation: { operationType: 'wildcard' }};
    const sync: FragmentSelectorShape = { ...plain, synchronous: true };

    it('should keep shapes without the flag', () => {
      const shapes: FragmentSelectorShape[] = [
        plain,
        { ...plain, joinBindings: true },
        { ...plain, children: [ plain ]},
        { type: 'disjunction', children: [ plain ]},
        { type: 'negation', child: plain },
      ];
      for (const shape of shapes) {
        expect(removeShapeFlag(shape, 'synchronous')).toBe(shape);
      }
    });

    it('should remove the flag', () => {
      expect(removeShapeFlag(sync, 'synchronous')).toEqual(plain);
      expect(removeShapeFlag({ ...plain, children: [ sync ]}, 'synchronous'))
        .toEqual({ ...plain, children: [ plain ]});
      expect(removeShapeFlag({ ...sync, children: [ plain ]}, 'synchronous'))
        .toEqual({ ...plain, children: [ plain ]});
      expect(removeShapeFlag({ type: 'conjunction', children: [ plain, sync ]}, 'synchronous'))
        .toEqual({ type: 'conjunction', children: [ plain, plain ]});
      expect(removeShapeFlag({ type: 'arity', min: 1, child: sync }, 'synchronous'))
        .toEqual({ type: 'arity', min: 1, child: plain });
      expect(removeShapeFlag({ ...sync, joinBindings: true }, 'joinBindings')).toEqual(sync);
      expect(removeShapeFlag({ ...sync, batch: true }, 'batch')).toEqual(sync);
      expect(removeShapeFlag({ ...sync, encodedTerms: true }, 'encodedTerms')).toEqual(sync);
    });
  });

  describe('#removeShapeFlags', () => {
    const plain: FragmentSelectorShape = { type: 'operation', operation: { operationType: 'wildcard' }};
    const flagged: FragmentSelectorShape = { ...plain, synchronous: true, batch: true };

    it('should keep shapes without the flags', () => {
      const shape: FragmentSelectorShape = { ...plain, joinBindings: true, children: [ plain ]};
      expect(removeShapeFlags(shape, [ 'synchronous', 'batch' ])).toBe(shape);
    });

    it('should remove all given flags', () => {
      expect(removeShapeFlags(flagged, [ 'synchronous', 'batch' ])).toEqual(plain);
      expect(removeShapeFlags({ ...plain, batch: true }, [ 'synchronous', 'batch' ])).toEqual(plain);
      expect(removeShapeFlags({ type: 'disjunction', children: [ flagged ]}, [ 'synchronous', 'batch' ]))
        .toEqual({ type: 'disjunction', children: [ plain ]});
      expect(removeShapeFlags(flagged, [ 'batch' ])).toEqual({ ...plain, synchronous: true });
    });
  });

  describe('#doesShapeAcceptOperationInContext', () => {
    const context = new ActionContext();

    it('should not accept an extension function without extensionFunctionsAlwaysPushdown', () => {
      expect(doesShapeAcceptOperationInContext(SHAPE_SPARQL_1_1, extensionFunctionFilter, context)).toBe(false);
    });

    it('should accept an extension function with extensionFunctionsAlwaysPushdown', () => {
      const contextPushdown = context.set(KeysInitQuery.extensionFunctionsAlwaysPushdown, true);
      expect(doesShapeAcceptOperationInContext(SHAPE_SPARQL_1_1, extensionFunctionFilter, contextPushdown)).toBe(true);
    });

    it('should apply the given options', () => {
      const shapeWithoutJoinBindings: FragmentSelectorShape = {
        type: 'operation',
        operation: { operationType: 'wildcard' },
      };
      expect(doesShapeAcceptOperationInContext(shapeWithoutJoinBindings, pattern, context)).toBe(true);
      expect(doesShapeAcceptOperationInContext(shapeWithoutJoinBindings, pattern, context, { joinBindings: true }))
        .toBe(false);
    });
  });

  describe('#getSourceSelectorShape', () => {
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });

    it('should request the shape in the given context for sources without context', async() => {
      const getSelectorShape = jest.fn(async() => SHAPE_SPARQL_1_1);
      await expect(getSourceSelectorShape(<any> { source: { getSelectorShape }}, context))
        .resolves.toBe(SHAPE_SPARQL_1_1);
      expect(getSelectorShape).toHaveBeenCalledWith(context);
    });

    it('should request the shape in the context of the source', async() => {
      const getSelectorShape = jest.fn(async() => SHAPE_SPARQL_1_1);
      const sourceContext = new ActionContext({ [KeysInitQuery.lenient.name]: true });
      await expect(getSourceSelectorShape(<any> { source: { getSelectorShape }, context: sourceContext }, context))
        .resolves.toBe(SHAPE_SPARQL_1_1);
      expect(getSelectorShape).toHaveBeenCalledWith(context.merge(sourceContext));
    });
  });

  describe('#passFullOperationToSource', () => {
    const serviceExecutor: IServiceExecutor = { execute: async() => []};
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const contextExecutors = context.set(KeysInitQuery.serviceExecutors, { 'ex:executor': serviceExecutor });
    let getSelectorShape: jest.Mock;
    let source: IQuerySourceWrapper;

    beforeEach(() => {
      getSelectorShape = jest.fn(async() => SHAPE_SPARQL_1_1);
      source = <any> { source: { referenceValue: 'ex:source', getSelectorShape }};
    });

    it('should be true for a single source that accepts the operation', async() => {
      await expect(passFullOperationToSource(pattern, [ source ], context)).resolves.toBe(true);
    });

    it('should be false for an extension function without extensionFunctionsAlwaysPushdown', async() => {
      await expect(passFullOperationToSource(extensionFunctionFilter, [ source ], context)).resolves.toBe(false);
    });

    it('should be true for an extension function with extensionFunctionsAlwaysPushdown', async() => {
      const contextPushdown = context.set(KeysInitQuery.extensionFunctionsAlwaysPushdown, true);
      await expect(passFullOperationToSource(extensionFunctionFilter, [ source ], contextPushdown)).resolves.toBe(true);
    });

    it('should be true for SERVICE clauses without a custom executor', async() => {
      const operation = AF.createJoin([ pattern, AF.createService(pattern, DF.namedNode('ex:other')) ]);
      await expect(passFullOperationToSource(operation, [ source ], contextExecutors)).resolves.toBe(true);
    });

    it('should be true for SERVICE clauses with a variable target', async() => {
      const operation = AF.createJoin([ pattern, AF.createService(pattern, DF.variable('service')) ]);
      await expect(passFullOperationToSource(operation, [ source ], contextExecutors)).resolves.toBe(true);
    });

    it('should be true for a nested SERVICE clause with a custom executor', async() => {
      const operation = AF.createService(
        AF.createService(pattern, DF.namedNode('ex:executor')),
        DF.namedNode('ex:other'),
      );
      await expect(passFullOperationToSource(operation, [ source ], contextExecutors)).resolves.toBe(true);
    });

    it('should be false for a SERVICE clause with a custom executor', async() => {
      const operation = AF.createJoin([ pattern, AF.createService(pattern, DF.namedNode('ex:executor')) ]);
      await expect(passFullOperationToSource(operation, [ source ], contextExecutors)).resolves.toBe(false);
      expect(getSelectorShape).not.toHaveBeenCalled();
    });

    it('should be false for a SERVICE clause with a custom executor from the executor creator', async() => {
      const operation = AF.createJoin([ pattern, AF.createService(pattern, DF.namedNode('ex:executor')) ]);
      const contextCreator = context.set(
        KeysInitQuery.serviceExecutorCreator,
        (serviceNamedNode: RDF.NamedNode) => serviceNamedNode.value === 'ex:executor' ? serviceExecutor : undefined,
      );
      await expect(passFullOperationToSource(operation, [ source ], contextCreator)).resolves.toBe(false);
    });

    it('should throw when both custom SERVICE executors and an executor creator are configured', async() => {
      const contextBoth = contextExecutors.set(KeysInitQuery.serviceExecutorCreator, () => undefined);
      await expect(passFullOperationToSource(pattern, [], contextBoth))
        .rejects.toThrow('Illegal simultaneous usage of serviceExecutorCreator and serviceExecutors in context');
    });
  });
});
