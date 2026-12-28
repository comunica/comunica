#!/bin/bash
for source in "hdt@$(dirname "${BASH_SOURCE[0]}")/assets/test.hdt" "$(dirname "${BASH_SOURCE[0]}")/assets/test.hdt"; do
  if [[ $($COMUNICA_TEST_BIN_RUNNER ./comunica-sparql-hdt "$source" "SELECT * WHERE { ?s ?p ?o }" | wc -l) -lt 7 ]]; then
    echo "Unexpected npm bin output for $source"
    exit 1
  fi
done
