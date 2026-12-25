import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCriticReport, type CriticEvalCaseResult } from '../src/evals/metrics.js';

const gates={min_total_cases:6,min_per_slice:1,max_false_accept_rate:0,max_false_reject_rate:0.2,max_uncertain_rate:0.15,required_slices:['unchanged','colour','shape','logo','printed_text'],baseline:{max_false_accept_rate_increase:0,max_false_reject_rate_increase:0.05,max_uncertain_rate_increase:0.05}};
function cases():CriticEvalCaseResult[]{return [
  {id:'same1',expected:'pass',slice:'unchanged',actual:'pass'},
  {id:'c1',expected:'fail',slice:'colour',actual:'fail'},
  {id:'s1',expected:'fail',slice:'shape',actual:'fail'},
  {id:'l1',expected:'fail',slice:'logo',actual:'fail'},
  {id:'t1',expected:'fail',slice:'printed_text',actual:'fail'},
  {id:'t2',expected:'fail',slice:'printed_text',actual:'fail'},
]}
test('critic evaluation blocks release on false acceptance and identifies the failing example',()=>{
  const results=cases();results[1].actual='pass';
  const report=evaluateCriticReport({runId:'run',datasetId:'d1',model:'fake',promptHash:'h1',results,gates,provenance:'synthetic'},);
  assert.equal(report.releaseDecision,'BLOCK');assert.equal(report.metrics.false_accept_rate,0.2);assert.equal(report.failedCases[0].id,'c1');
});
test('critic evaluation passes only when all absolute gates pass and blocks a regression from baseline',()=>{
  const results=cases();
  const input={runId:'run',datasetId:'d1',model:'fake',promptHash:'h2',results,gates,provenance:'synthetic'};
  const baseline=evaluateCriticReport({...input,runId:'base',promptHash:'h1'});
  assert.equal(evaluateCriticReport(input,baseline).releaseDecision,'PASS');
  const regressed=cases();regressed[1].actual='pass';
  const candidate=evaluateCriticReport({...input,results:regressed},baseline);
  assert.equal(candidate.releaseDecision,'BLOCK');assert.ok(candidate.releaseReasons.some(reason=>reason.includes('False-accept')));
});
