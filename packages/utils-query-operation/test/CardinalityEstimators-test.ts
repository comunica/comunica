import type { IDataset, QueryResultCardinality } from '@comunica/types';
import { AlgebraFactory, Algebra } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import {
  estimateCardinality,
  estimateMinusCardinality,
  estimateUnionCardinality,
  getGroupOutputCardinality,
} from '../lib/CardinalityEstimators';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('CardinalityEstimators', () => {
  let dataset: IDataset;
  const datasetUri = 'http://localhost/sparql';

  beforeEach(() => {
    jest.resetAllMocks();
    jest.restoreAllMocks();
    dataset = {
      getCardinality: jest.fn().mockImplementation(
        (operation: Algebra.Operation): QueryResultCardinality | undefined => {
          if (operation.type === Algebra.Types.PATTERN) {
            return { type: 'estimate', value: 2, dataset: datasetUri };
          }
          if (operation.type === Algebra.Types.NOP) {
            return { type: 'exact', value: 0, dataset: datasetUri };
          }
        },
      ),
      source: datasetUri,
      uri: datasetUri,
    };
  });

  describe('estimateCardinality', () => {
    const namedNode = DF.namedNode('ex:p');
    const pattern1 = AF.createPattern(DF.variable('s'), DF.variable('p1'), DF.variable('o1'));
    const pattern2 = AF.createPattern(DF.variable('s'), DF.variable('p2'), DF.variable('o2'));

    it('should return estimated infinity for an unsupported operation', async() => {
      const operation = <Algebra.Operation>{ type: 'unsupported' };
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: Number.POSITIVE_INFINITY,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(1);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
    });

    it('should return 1 for ask', async() => {
      const operation = <Algebra.Operation>{ type: Algebra.Types.ASK };
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'exact',
        value: 1,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(1);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
    });

    it.each([
      Algebra.Types.LOAD,
      Algebra.Types.DELETE_INSERT,
      Algebra.Types.ADD,
      Algebra.Types.COMPOSITE_UPDATE,
      Algebra.Types.CLEAR,
      Algebra.Types.NOP,
      Algebra.Types.DROP,
      Algebra.Types.CREATE,
      Algebra.Types.MOVE,
      Algebra.Types.COPY,
    ])('should return exact 0 for %s', async(type) => {
      const operation = <Algebra.Operation>{ type };
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'exact',
        value: 0,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(1);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
    });

    it.each([
      Algebra.Types.SERVICE,
      Algebra.Types.DESCRIBE,
      Algebra.Types.EXPRESSION,
    ])('should return estimated infinity for %s', async(type) => {
      const operation = <Algebra.Operation>{ type };
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: Number.POSITIVE_INFINITY,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(1);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
    });

    it.each([
      Algebra.Types.PROJECT,
      Algebra.Types.FILTER,
      Algebra.Types.ORDER_BY,
      Algebra.Types.CONSTRUCT,
      Algebra.Types.EXTEND,
      Algebra.Types.FROM,
      Algebra.Types.GRAPH,
    ])('should return estimate for %s using input', async(type) => {
      const operation = <Algebra.Operation>{ type, input: pattern1 };
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: 2,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(2);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, (<any> operation).input);
    });

    it('should return exact 1 for a group without variables without estimating its input', async() => {
      const operation = AF.createGroup(AF.createValues([], []), [], []);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'exact',
        value: 1,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(1);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
    });

    it.each([
      [ 'estimated infinity for a group with variables', [{}, {}], 'estimate', Number.POSITIVE_INFINITY ],
      [ 'exact 0 for a group with variables over an empty input', [], 'exact', 0 ],
    ])('should return %s', async(_description, inputBindings, type, value) => {
      const operation = AF.createGroup(AF.createValues([], inputBindings), [ DF.variable('s') ], []);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({ type, value, dataset: datasetUri });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(2);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, operation.input);
    });

    it.each([
      [ 'estimated infinity for a distinct', Algebra.Types.DISTINCT, [{}, {}], 'estimate', Number.POSITIVE_INFINITY ],
      [ 'exact 0 for a distinct over an empty input', Algebra.Types.DISTINCT, [], 'exact', 0 ],
      [ 'estimated infinity for a reduced', Algebra.Types.REDUCED, [{}, {}], 'estimate', Number.POSITIVE_INFINITY ],
      [ 'exact 0 for a reduced over an empty input', Algebra.Types.REDUCED, [], 'exact', 0 ],
    ])('should return %s', async(_description, operationType, inputBindings, type, value) => {
      const input = AF.createValues([], inputBindings);
      const operation = operationType === Algebra.Types.DISTINCT ? AF.createDistinct(input) : AF.createReduced(input);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({ type, value, dataset: datasetUri });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(2);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, input);
    });

    it.each([
      Algebra.Types.ZERO_OR_ONE_PATH,
      Algebra.Types.ZERO_OR_MORE_PATH,
      Algebra.Types.ONE_OR_MORE_PATH,
      Algebra.Types.INV,
    ])('should return estimate for %s using path', async(type) => {
      const operation = <Algebra.Operation>{ type, path: pattern1 };
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: 2,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(2);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, (<any> operation).path);
    });

    it.each([
      Algebra.Types.UNION,
      Algebra.Types.SEQ,
      Algebra.Types.ALT,
    ])('should return estimate for %s using input', async(type) => {
      const operation = <Algebra.Operation>{ type, input: [ pattern1, pattern2 ]};
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: 4,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(3);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, (<any> operation).input[0]);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(3, (<any> operation).input[1]);
    });

    it('should return estimate for join', async() => {
      const input = [ pattern1, pattern2 ];
      const operation = <Algebra.Operation>{ type: Algebra.Types.JOIN, input };
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: 2,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(3);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, (<any> operation).input[0]);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(3, (<any> operation).input[1]);
    });

    it('should return estimate for bgp', async() => {
      const patterns = [ pattern1, pattern2 ];
      const operation = <Algebra.Operation>{ type: Algebra.Types.BGP, patterns };
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: 2,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(3);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, (<any> operation).patterns[0]);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(3, (<any> operation).patterns[1]);
    });

    it.each([
      [ 'with offset and length', 1, 1, 1 ],
      [ 'with offset and a length above the estimate', 1, 3, 2 ],
      [ 'with offset without length', 1, undefined, 2 ],
      [ 'with an offset above the estimate', 5, undefined, 2 ],
    ])('should return estimate for slice over an estimate %s, without subtracting the offset', async(
      _description,
      start,
      length,
      value,
    ) => {
      const operation = AF.createSlice(pattern1, start, length);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(2);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, operation.input);
    });

    it.each([
      [ 'with offset and length', 1, 1, 1 ],
      [ 'with offset and a length above the remainder', 1, 3, 2 ],
      [ 'with offset without length', 1, undefined, 2 ],
      [ 'with an offset above the cardinality', 5, undefined, 0 ],
    ])('should return exact for slice over an exact cardinality %s', async(_description, start, length, value) => {
      const operation = AF.createSlice(AF.createValues([], [{}, {}, {}]), start, length);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'exact',
        value,
        dataset: datasetUri,
      });
    });

    it('should not modify the cardinality of the input of a slice', async() => {
      const inputCardinality: QueryResultCardinality = { type: 'exact', value: 3, dataset: datasetUri };
      jest.spyOn(dataset, 'getCardinality')
        .mockImplementation(async operation => operation.type === Algebra.Types.PATTERN ? inputCardinality : undefined);
      const operation = AF.createSlice(pattern1, 1, 1);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'exact',
        value: 1,
        dataset: datasetUri,
      });
      expect(inputCardinality).toEqual({ type: 'exact', value: 3, dataset: datasetUri });
    });

    it('should return estimate for slice over nop', async() => {
      const operation = AF.createSlice(AF.createNop(), 1, 2);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'exact',
        value: 0,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(2);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, operation.input);
    });

    it('should return estimated infinity for minus', async() => {
      const operation = AF.createMinus(pattern1, pattern2);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: Number.POSITIVE_INFINITY,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(2);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, operation.input[0]);
    });

    it('should return exact 0 for minus over an empty first input', async() => {
      const operation = AF.createMinus(AF.createNop(), pattern2);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'exact',
        value: 0,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(2);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, operation.input[0]);
    });

    it('should return estimated infinity for minus with the deprecated estimateMinusCardinality', async() => {
      const operation = AF.createMinus(pattern1, pattern2);
      await expect(estimateMinusCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: Number.POSITIVE_INFINITY,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(1);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation.input[0]);
    });

    it('should return estimate for pattern', async() => {
      const operation = pattern1;
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: 2,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(1);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
    });

    it('should return estimate for nps', async() => {
      const operation = AF.createNps([ namedNode ]);
      const expectedLink = AF.createLink(namedNode);
      const expectedSeq = AF.createSeq([ expectedLink ]);
      const expectedTotalPattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
      const expectedLinkPattern = AF.createPattern(DF.variable('s'), namedNode, DF.variable('o'));
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: 0,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(5);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, expectedSeq);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(3, expectedLink);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(4, expectedLinkPattern);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(5, expectedTotalPattern);
    });

    it('should return estimate for path', async() => {
      const expectedPredicatePattern = AF.createPattern(DF.variable('s'), namedNode, DF.variable('o'));
      const operation = AF.createPath(pattern1.subject, AF.createLink(namedNode), pattern1.object);
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'estimate',
        value: 2,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(3);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(2, operation.predicate);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(3, expectedPredicatePattern);
    });

    it.each([ 0, 1, 10 ])(`should return estimate for ${Algebra.Types.VALUES} with %d bindings`, async(count) => {
      const operation = <Algebra.Operation>{ type: Algebra.Types.VALUES, bindings: { length: count }};
      await expect(estimateCardinality(operation, dataset)).resolves.toEqual({
        type: 'exact',
        value: count,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenCalledTimes(1);
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, operation);
    });
  });

  describe('estimateUnionCardinality', () => {
    it('should return 0 without any input', async() => {
      await expect(estimateUnionCardinality([], dataset)).resolves.toEqual({
        type: 'exact',
        value: 0,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).not.toHaveBeenCalled();
    });

    it('should return the sum of input', async() => {
      const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
      await expect(estimateUnionCardinality([ pattern ], dataset)).resolves.toEqual({
        type: 'estimate',
        value: 2,
        dataset: datasetUri,
      });
      expect(dataset.getCardinality).toHaveBeenNthCalledWith(1, pattern);
    });
  });

  describe('getGroupOutputCardinality', () => {
    it.each<[string, string[], QueryResultCardinality, QueryResultCardinality]>([
      [ 'exact 1 without variables', [], { type: 'exact', value: 0, dataset: datasetUri }, { type: 'exact', value: 1 }],
      [
        'an estimate of the input with variables',
        [ 's' ],
        { type: 'exact', value: 3, dataset: datasetUri },
        { type: 'estimate', value: 3, dataset: datasetUri },
      ],
      [
        'the input for an empty input with variables',
        [ 's' ],
        { type: 'exact', value: 0, dataset: datasetUri },
        { type: 'exact', value: 0, dataset: datasetUri },
      ],
    ])('should return %s', (_description, variableNames, inputCardinality, outputCardinality) => {
      const group = AF.createGroup(AF.createNop(), variableNames.map(name => DF.variable(name)), []);
      expect(getGroupOutputCardinality(group, inputCardinality)).toEqual(outputCardinality);
    });
  });
});
