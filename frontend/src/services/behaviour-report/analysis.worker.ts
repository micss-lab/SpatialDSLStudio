import { AnalysisJob, runJob } from './analysis-jobs';

/* eslint-disable-next-line no-restricted-globals */
const worker = self;

worker.onmessage = (event: MessageEvent<AnalysisJob>) => worker.postMessage(runJob(event.data));
