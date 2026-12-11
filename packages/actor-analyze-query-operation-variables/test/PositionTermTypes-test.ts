import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import { termTypesOfPatternPosition, termTypesOfPosition } from '../lib/PositionTermTypes';
import { ANY_TERM_TYPES } from '../lib/TermTypes';

const RESOURCE_TERM_TYPES = [ 'NamedNode', 'BlankNode' ];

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

  describe('termTypesOfPatternPosition', () => {
    it('should give the term types of the position in the RDF variant of the context', () => {
      const context = new ActionContext({ [KeysInitQuery.rdfVariant.name]: 'symmetricRdf' });
      expect(termTypesOfPatternPosition('subject', context)).toEqual(ANY_TERM_TYPES);
      expect(termTypesOfPatternPosition('graph', context)).toEqual(RESOURCE_TERM_TYPES);
    });

    it('should also give the default graph for the graph in union default graph mode', () => {
      const context = new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true });
      expect(termTypesOfPatternPosition('graph', context)).toEqual([ 'NamedNode', 'BlankNode', 'DefaultGraph' ]);
      expect(termTypesOfPatternPosition('subject', context)).toEqual(RESOURCE_TERM_TYPES);
    });
  });
});
