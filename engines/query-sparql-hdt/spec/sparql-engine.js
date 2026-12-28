const QueryEngine = require('@comunica/query-sparql-hdt').QueryEngine;
module.exports = require('@comunica/actor-init-query/spec/sparql-engine-base.js')(new QueryEngine());
