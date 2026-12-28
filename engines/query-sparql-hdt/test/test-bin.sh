#!/bin/bash
if [[ $($COMUNICA_TEST_BIN_RUNNER ./comunica-sparql-hdt "hdt@$(dirname "${BASH_SOURCE[0]}")/assets/test.hdt" "SELECT * WHERE { ?s ?p ?o }" | wc -l) -lt 7 ]]; then
  echo "Unexpected npm bin output"
  exit 1
fi
