#!/usr/bin/env node

import { testEngineCompat } from '../lib/testEngineCompat';

// eslint-disable-next-line ts/no-floating-promises
testEngineCompat(process.cwd());
