export type ExpectedCriticCase={id:string;expected:'pass'|'fail';slice:string};
export type CriticEvalCaseResult=ExpectedCriticCase&{actual:'pass'|'fail'|'uncertain'|'error';confidence?:number;explanation?:string;error?:string};
export type CriticEvalReport={runId:string;datasetId:string;model:string;promptHash:string;provenance:string;createdAt:string;metrics:Record<string,unknown>;releaseDecision:'PASS'|'BLOCK';releaseReasons:string[];failedCases:CriticEvalCaseResult[];baselineComparison?:Record<string,number>};
export function evaluateCriticReport(input:{runId:string;datasetId:string;model:string;promptHash:string;results:CriticEvalCaseResult[];gates:any;provenance:string},baseline?:CriticEvalReport):CriticEvalReport{
  const total=input.results.length,valid=input.results.filter(r=>r.actual!=='error'),changed=valid.filter(r=>r.expected==='fail'),same=valid.filter(r=>r.expected==='pass');
  const fa=changed.filter(r=>r.actual==='pass').length,fr=same.filter(r=>r.actual==='fail').length,uncertain=valid.filter(r=>r.actual==='uncertain').length,errors=input.results.filter(r=>r.actual==='error').length;
  const rate=(n:number,d:number)=>d?n/d:1;
  const slices=Object.fromEntries([...new Set(input.results.map(r=>r.slice))].map(slice=>{const cases=input.results.filter(r=>r.slice===slice),hits=cases.filter(r=>r.expected==='fail'&&r.actual==='fail').length;return[slice,{count:cases.length,changed_recall:cases.filter(r=>r.expected==='fail').length?hits/cases.filter(r=>r.expected==='fail').length:null,pass_rate:cases.filter(r=>r.expected==='pass').length?cases.filter(r=>r.expected==='pass'&&r.actual==='pass').length/cases.filter(r=>r.expected==='pass').length:null}]}));
  const metrics={total_cases:total,valid_outputs:valid.length,errors,false_accepts:fa,false_accept_rate:rate(fa,changed.length),false_rejects:fr,false_reject_rate:rate(fr,same.length),uncertain,uncertain_rate:rate(uncertain,total),slices};
  const reasons:string[]=[];
  if(total<input.gates.min_total_cases)reasons.push(`Need at least ${input.gates.min_total_cases} cases; got ${total}.`);
  for(const slice of input.gates.required_slices){const n=input.results.filter(r=>r.slice===slice).length;if(n<input.gates.min_per_slice)reasons.push(`Slice ${slice} has ${n} cases; need ${input.gates.min_per_slice}.`);}
  if(errors)reasons.push(`${errors} cases had model/provider/schema errors.`);
  if(rate(fa,changed.length)>input.gates.max_false_accept_rate)reasons.push(`False-accept rate ${rate(fa,changed.length)} exceeds ${input.gates.max_false_accept_rate}.`);
  if(rate(fr,same.length)>input.gates.max_false_reject_rate)reasons.push(`False-reject rate ${rate(fr,same.length)} exceeds ${input.gates.max_false_reject_rate}.`);
  if(rate(uncertain,total)>input.gates.max_uncertain_rate)reasons.push(`Uncertain rate ${rate(uncertain,total)} exceeds ${input.gates.max_uncertain_rate}.`);
  const report:CriticEvalReport={runId:input.runId,datasetId:input.datasetId,model:input.model,promptHash:input.promptHash,provenance:input.provenance,createdAt:new Date().toISOString(),metrics,releaseDecision:'BLOCK',releaseReasons:reasons,failedCases:input.results.filter(r=>r.expected==='fail'&&r.actual!=='fail'||r.expected==='pass'&&r.actual!=='pass'||r.actual==='error')};
  if(baseline){
    if(baseline.datasetId!==input.datasetId)reasons.push(`Baseline dataset ${baseline.datasetId} differs from candidate dataset ${input.datasetId}.`);
    const bm=baseline.metrics as any;const comparison={false_accept_rate_increase:(metrics.false_accept_rate as number)-Number(bm.false_accept_rate),false_reject_rate_increase:(metrics.false_reject_rate as number)-Number(bm.false_reject_rate),uncertain_rate_increase:(metrics.uncertain_rate as number)-Number(bm.uncertain_rate)};report.baselineComparison=comparison;const bg=input.gates.baseline;if(comparison.false_accept_rate_increase>bg.max_false_accept_rate_increase)reasons.push('False-accept rate regressed against the accepted baseline.');if(comparison.false_reject_rate_increase>bg.max_false_reject_rate_increase)reasons.push('False-reject rate regression exceeded baseline allowance.');if(comparison.uncertain_rate_increase>bg.max_uncertain_rate_increase)reasons.push('Uncertain rate regression exceeded baseline allowance.');
  }
  report.releaseDecision=reasons.length?'BLOCK':'PASS';return report;
}
