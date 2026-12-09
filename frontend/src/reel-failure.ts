type FailureCall = {
  provider: string;
  operation: string;
  status: string;
  error?: string | null;
  job_id?: string | null;
  created_at?: string;
};

const stages: Record<string, string> = {
  planner: 'Product selection',
  director: 'Ad planning',
  director_revision: 'Shot revision',
  director_refinement: 'Ad plan revision',
  claims_reviewer: 'Product claims review',
  budget: 'Video budget check',
  image_to_video: 'Video generation',
  critic: 'Product identity review',
  text_to_speech: 'Narration',
  transcription: 'Caption timing',
};
const providers: Record<string, string> = {
  gemini: 'Google Gemini', huggingface: 'Hugging Face', fal: 'fal', groq: 'Groq', elevenlabs: 'ElevenLabs',
};

export function reelFailure(job: {id:string; error?:string|null}, calls: FailureCall[]) {
  const error = job.error || '';
  const failed = calls.filter(call => call.job_id === job.id && !!error &&
    ((call.status === 'failed' && call.error === error) ||
      (call.status === 'uncertain' && call.operation === 'image_to_video' && error.includes('image_to_video'))))
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0];
  const stage = failed && stages[failed.operation];
  const provider = failed && providers[failed.provider];
  const http = /HTTP (\d{3})\b/.exec(error)?.[1];
  const uncertainVideo = /uncertain provider|needs reconciliation|reconcile before/i.test(error) && error.includes('image_to_video');
  if (uncertainVideo) {
    return {
      title: 'Video generation outcome unconfirmed',
      description: `${provider || 'The video provider'} did not confirm whether it created the clip. A fresh generation can use additional quota.`,
      action: 'Open the unfinished shot to start a fresh generation.',
      canRetry: false,
    };
  }
  const title = stage ? stage + ' stopped' : 'Reel paused';
  if (failed?.provider === 'gemini' && http === '400') {
    const reason = /\(([^()]+)\)$/.exec(error)?.[1];
    return {
      title,
      description: `Google Gemini rejected the ${stage?.toLowerCase() || 'workflow'} request (HTTP 400).${reason ? ' Reason recorded: '+reason+'.' : ' The saved response has no more specific reason.'}${failed.operation === 'director' ? ' Shot planning stopped before video generation.' : ''}`,
      action: 'Retry reel sends a fresh request to Gemini.',
      canRetry: true,
    };
  }
  if (provider && http && (http === '429' || http.startsWith('5'))) {
    const reason = http === '429' ? 'rate-limited the request' : 'could not process the request';
    return {
      title,
      description: `${provider} ${reason} (HTTP ${http}).${failed?.operation === 'director' ? ' The product was selected, but its ad plan was not created.' : ''}`,
      action: 'Retry this reel to continue.',
      canRetry: true,
    };
  }
  return {
    title,
    description: error ? (provider ? provider + ' · ' + error : error) : 'An error stopped the reel before it finished.',
    action: 'Retry this reel or check its provider calls for details.',
    canRetry: true,
  };
}
