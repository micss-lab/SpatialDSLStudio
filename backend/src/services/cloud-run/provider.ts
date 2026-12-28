import { RunNotebook } from '../../../../shared/run-notebook';

export type RemoteState =
  | { state: 'preparing' | 'queued' | 'running' | 'complete' | 'cancelled' }
  | { state: 'failed'; message: string };

export interface RemoteAccount {
  username: string;
  gpuSecondsLeft?: number;
}

/** The user's access is refused. A retry with the same token does not help. */
export class ProviderAccessError extends Error {}

/** The service refuses the request. A retry does not help. */
export class ProviderRequestError extends Error {}

/** A service that runs a notebook with a bundle of files. A `ref` names one run at the service. */
export interface CloudProvider {
  readonly name: string;
  /** The folders in the machine of the service. */
  readonly folders: { input: string; results: string };
  account(token: string): Promise<RemoteAccount>;
  /** Sends the files of a run. The run can start when `inputState` is not 'preparing'. */
  upload(token: string, ref: string, bundle: Buffer): Promise<void>;
  inputState(token: string, ref: string): Promise<RemoteState>;
  /** Starts the run and returns the address of its page. */
  start(token: string, ref: string, notebook: RunNotebook, content: string): Promise<string>;
  runState(token: string, ref: string): Promise<RemoteState>;
  /** The files of the results folder whose names match. */
  results(token: string, ref: string, matches: (name: string) => boolean): Promise<Array<{ name: string; data: Buffer }>>;
  /** The last lines that the run printed. */
  logTail(token: string, ref: string): Promise<string>;
  stop(token: string, ref: string): Promise<void>;
  removeInput(token: string, ref: string): Promise<void>;
}
