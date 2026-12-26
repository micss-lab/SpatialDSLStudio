import { AnalysisJob, AnalysisReply, AnalysisResult } from './analysis-jobs';

/** Runs a job outside the page, so that the page stays usable and `cancel` stops the work at once. */
export function startJob<J extends AnalysisJob>(job: J): { result: Promise<AnalysisResult<J>>; cancel: () => void } {
  const worker = new Worker(new URL('./analysis.worker.ts', import.meta.url));
  const result = new Promise<AnalysisResult<J>>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<AnalysisReply>) => {
      worker.terminate();
      if ('error' in event.data) reject(new Error(event.data.error));
      else resolve(event.data.result as AnalysisResult<J>);
    };
    worker.onerror = event => {
      worker.terminate();
      reject(new Error(event.message || 'Studio could not start the calculation. Load the page again.'));
    };
    worker.postMessage(job);
  });
  return { result, cancel: () => worker.terminate() };
}
