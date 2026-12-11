# Comunica Fold Static Expressions Optimize Query Operation Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-optimize-query-operation-fold-static-expressions.svg)](https://www.npmjs.com/package/@comunica/actor-optimize-query-operation-fold-static-expressions)

An [Optimize Query Operation](https://github.com/comunica/comunica/tree/master/packages/bus-optimize-query-operation) actor
that replaces every expression without variables by the term it evaluates to, such as `sameTerm(<a>, <b>)` by `false`.
A conjunction with a false operand becomes false, and a disjunction with a true operand true.
An expression that raises an error, or that gives another value in each evaluation, such as `RAND()`, is kept.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-optimize-query-operation-fold-static-expressions
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-optimize-query-operation-fold-static-expressions/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:optimize-query-operation/actors#fold-static-expressions",
      "@type": "ActorOptimizeQueryOperationFoldStaticExpressions",
      "mediatorExpressionEvaluatorFactory": { "@id": "urn:comunica:default:expression-evaluator-factory/mediators#main" }
    }
  ]
}
```

### Config Parameters

* `mediatorExpressionEvaluatorFactory`: A mediator over the [Expression Evaluator Factory bus](https://github.com/comunica/comunica/tree/master/packages/bus-expression-evaluator-factory), to evaluate the expressions with.
