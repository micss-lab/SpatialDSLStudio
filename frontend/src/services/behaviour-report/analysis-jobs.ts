import { SystemCheck, SystemNet, SystemRun, checkSystemNet, simulateSystemNet } from '../system-net/timed-net';

/** The calculations that can take many seconds, as data that a web worker can receive. */
export type AnalysisJob =
  | { kind: 'check'; net: SystemNet; trustOutside: boolean }
  | { kind: 'run'; net: SystemNet; seconds: number };

export type AnalysisResult<J extends AnalysisJob> = J extends { kind: 'check' } ? SystemCheck : SystemRun;

export type AnalysisReply = { result: SystemCheck | SystemRun } | { error: string };

export function runJob(job: AnalysisJob): AnalysisReply {
  try {
    return {
      result: job.kind === 'check' ? checkSystemNet(job.net, { trustOutside: job.trustOutside }) : simulateSystemNet(job.net, job.seconds),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
