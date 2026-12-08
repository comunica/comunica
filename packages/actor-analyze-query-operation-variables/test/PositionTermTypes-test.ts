import { ANY_TERM_TYPES } from '@comunica/bus-analyze-query-operation';
import { RESOURCE_TERM_TYPES, termTypesOfPosition } from '../lib/PositionTermTypes';

describe('PositionTermTypes', () => {
  describe('termTypesOfPosition', () => {
    it.each(<const> [
      [ 'subject', undefined, RESOURCE_TERM_TYPES ],
      [ 'subject', 'rdf', RESOURCE_TERM_TYPES ],
      [ 'subject', 'symmetricRdf', ANY_TERM_TYPES ],
      [ 'subject', 'generalizedRdf', ANY_TERM_TYPES ],
      [ 'predicate', 'symmetricRdf', [ 'NamedNode' ]],
      [ 'predicate', 'generalizedRdf', ANY_TERM_TYPES ],
      [ 'object', undefined, ANY_TERM_TYPES ],
      [ 'graph', undefined, RESOURCE_TERM_TYPES ],
      [ 'graph', 'symmetricRdf', RESOURCE_TERM_TYPES ],
    ])('should give for the %s position in %s', (position, rdfVariant, termTypes) => {
      expect(termTypesOfPosition(position, rdfVariant)).toEqual(termTypes);
    });
  });
});
