import { spawnSync } from 'node:child_process';
// Run the two backend test files serially and propagate the Node test runner's exit status.
const result = spawnSync(process.execPath,['--import','tsx','--test','--test-concurrency=1','test/api.test.ts','test/reliability.test.ts'],{stdio:'inherit'});
process.exitCode=result.status ?? 1;
