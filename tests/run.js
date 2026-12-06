// Run from the repository root: gjs -m tests/run.js
import System from 'system';

import {runTests} from './harness.js';

import './display.test.js';
import './pair.test.js';
import './refresh.test.js';
import './sources.test.js';

const failures = await runTests();
System.exit(failures > 0 ? 1 : 0);
