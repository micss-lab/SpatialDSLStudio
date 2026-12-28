import { BUNDLE_FILENAME, RunNotebook } from '../../../../shared/run-notebook';
import { CloudProvider, ProviderAccessError, ProviderRequestError, RemoteAccount, RemoteState } from './provider';

const API = 'https://api.kaggle.com/v1';
const KERNELS = 'kernels.KernelsApiService';
const DATASETS = 'datasets.DatasetApiService';
const TIMEOUT_MS = 60_000;
const RESULTS_FOLDER = 'results';
const MAX_RESULT_BYTES = 100 * 1024 * 1024;
const LOG_LINES = 15;

/** A run has one private notebook, and one private dataset with the generated files. */
export class KaggleProvider implements CloudProvider {
  readonly name = 'kaggle';
  readonly folders = { input: '/kaggle/input', results: `/kaggle/working/${RESULTS_FOLDER}` };

  private async request(url: string, init: RequestInit): Promise<Response> {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) return response;
    const text = await response.text();
    let message = `Kaggle answered with status ${response.status}.`;
    try {
      message = JSON.parse(text).error.message;
    } catch {
      // Kaggle sends a web page for some errors.
    }
    if (response.status === 401) throw new ProviderAccessError('Kaggle does not accept the API token.');
    if (response.status === 429 || response.status >= 500) throw new Error(message);
    throw new ProviderRequestError(message);
  }

  private async call<T>(token: string, service: string, method: string, body: Record<string, unknown>): Promise<T> {
    const response = await this.request(`${API}/${service}/${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await response.json() as T;
  }

  /** A ref is `user/name`. Kaggle refuses a notebook and a dataset with the same title. */
  private parts(ref: string): { user: string; slug: string; dataset: string } {
    const [user, slug] = ref.split('/');
    return { user, slug, dataset: `${slug}-files` };
  }

  async account(token: string): Promise<RemoteAccount> {
    let identity: { active?: boolean; username?: string };
    try {
      identity = await this.call(token, 'security.OAuthService', 'IntrospectToken', { token });
    } catch (error) {
      if (error instanceof ProviderRequestError) throw new ProviderAccessError('Kaggle does not know this API token.');
      throw error;
    }
    if (!identity.active || !identity.username) throw new ProviderAccessError('This Kaggle API token is not active.');
    const { gpuQuota } = await this.call<{ gpuQuota?: { timeUsed?: string; totalTimeAllowed?: string } }>(
      token, KERNELS, 'GetAcceleratorQuotaStatistics', {}
    ).catch(() => ({ gpuQuota: undefined }));
    const left = parseFloat(gpuQuota?.totalTimeAllowed ?? '') - parseFloat(gpuQuota?.timeUsed ?? '0');
    return { username: identity.username, ...(Number.isFinite(left) ? { gpuSecondsLeft: Math.max(0, left) } : {}) };
  }

  async upload(token: string, ref: string, bundle: Buffer): Promise<void> {
    const { user, dataset } = this.parts(ref);
    const upload = await this.call<{ token: string; createUrl: string }>(token, 'blobs.BlobApiService', 'StartBlobUpload', {
      type: 'DATASET', name: BUNDLE_FILENAME, contentType: 'application/octet-stream', contentLength: bundle.length,
    });
    await this.request(upload.createUrl, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(bundle),
    });
    const created = await this.call<{ error?: string }>(token, DATASETS, 'CreateDataset', {
      ownerSlug: user, slug: dataset, title: dataset, licenseName: 'unknown', isPrivate: true, files: [{ token: upload.token }],
    });
    if (created.error) throw new ProviderRequestError(created.error);
  }

  async inputState(token: string, ref: string): Promise<RemoteState> {
    const { user, dataset } = this.parts(ref);
    const answer = await this.call<{ status?: string }>(token, DATASETS, 'GetDatasetStatus', { ownerSlug: user, datasetSlug: dataset })
      // Kaggle refuses to show a dataset in the first seconds after it is made.
      .catch(error => { if (error instanceof ProviderRequestError) return { status: undefined }; throw error; });
    if (answer.status === 'READY') return { state: 'complete' };
    if (answer.status === 'FAILED' || answer.status === 'DELETED') return { state: 'failed', message: 'Kaggle could not store the generated files.' };
    return { state: 'preparing' };
  }

  async start(token: string, ref: string, notebook: RunNotebook, content: string): Promise<string> {
    const { accelerator } = notebook;
    const { user, slug, dataset } = this.parts(ref);
    const saved = await this.call<{ url?: string; error?: string }>(token, KERNELS, 'SaveKernel', {
      slug: ref, newTitle: slug, text: content, language: 'python', kernelType: 'notebook', isPrivate: true,
      enableGpu: notebook.gpu, enableInternet: notebook.internet, datasetDataSources: [`${user}/${dataset}`],
      sessionTimeoutSeconds: notebook.timeoutMinutes * 60,
      // Notebooks write nvidiaTeslaT4 where the API reads NvidiaTeslaT4.
      ...(accelerator ? { machineShape: accelerator.charAt(0).toUpperCase() + accelerator.slice(1) } : {}),
    });
    if (saved.error) throw new ProviderRequestError(saved.error);
    return saved.url || `https://www.kaggle.com/code/${ref}`;
  }

  async runState(token: string, ref: string): Promise<RemoteState> {
    const { user, slug } = this.parts(ref);
    const answer = await this.call<{ status?: string; failureMessage?: string }>(
      token, KERNELS, 'GetKernelSessionStatus', { userName: user, kernelSlug: slug }
    );
    switch (answer.status) {
      case 'RUNNING': return { state: 'running' };
      case 'COMPLETE': return { state: 'complete' };
      case 'ERROR': return { state: 'failed', message: answer.failureMessage || 'The notebook stopped with an error.' };
      case 'CANCEL_REQUESTED':
      case 'CANCEL_ACKNOWLEDGED': return { state: 'cancelled' };
      // The API leaves the first value of an enumeration out, which is QUEUED.
      default: return { state: 'queued' };
    }
  }

  async results(token: string, ref: string, matches: (name: string) => boolean): Promise<Array<{ name: string; data: Buffer }>> {
    const { user, slug } = this.parts(ref);
    const wanted: Array<{ name: string; url: string }> = [];
    let pageToken: string | undefined;
    do {
      const page = await this.call<{ files?: Array<{ url: string; fileName: string }>; nextPageToken?: string }>(
        token, KERNELS, 'ListKernelSessionOutput', { userName: user, kernelSlug: slug, pageSize: 100, ...(pageToken ? { pageToken } : {}) }
      );
      (page.files || []).forEach(file => {
        const name = file.fileName.startsWith(`${RESULTS_FOLDER}/`) ? file.fileName.slice(RESULTS_FOLDER.length + 1) : '';
        if (name && matches(name)) wanted.push({ name, url: file.url });
      });
      pageToken = page.nextPageToken || undefined;
    } while (pageToken);

    const files: Array<{ name: string; data: Buffer }> = [];
    let total = 0;
    for (const { name, url } of wanted) {
      // The address is signed, so it needs no token.
      const response = await this.request(url, {});
      total += Number(response.headers.get('content-length')) || 0;
      const data = total > MAX_RESULT_BYTES ? undefined : Buffer.from(await response.arrayBuffer());
      if (!data) throw new ProviderRequestError(`The recordings are larger than ${MAX_RESULT_BYTES / 1024 / 1024} MB. Record fewer samples or a shorter run.`);
      files.push({ name, data });
    }
    return files;
  }

  async logTail(token: string, ref: string): Promise<string> {
    const { user, slug } = this.parts(ref);
    const { log } = await this.call<{ log?: string }>(token, KERNELS, 'ListKernelSessionOutput', { userName: user, kernelSlug: slug });
    if (!log) return '';
    let text = log;
    try {
      text = JSON.parse(log).map((entry: { data?: string }) => entry.data || '').join('');
    } catch {
      // The log of some runs is plain text.
    }
    // eslint-disable-next-line no-control-regex
    const lines = text.replace(/\u001b\[[0-9;]*m/g, '').split('\n').map(line => line.trim());
    return lines.filter(line => line && !/Debugger warning|frozen_modules|PYDEVD_DISABLE|make the debugger miss|to python to disable|nbconvert|\[NbConvertApp\]/.test(line))
      .slice(-LOG_LINES).join('\n');
  }

  async stop(token: string, ref: string): Promise<void> {
    const { user, slug } = this.parts(ref);
    // The API can stop a run only by its session ID, which it does not give. A deleted notebook does not run.
    await this.call(token, KERNELS, 'DeleteKernel', { userName: user, kernelSlug: slug });
  }

  async removeInput(token: string, ref: string): Promise<void> {
    const { user, dataset } = this.parts(ref);
    await this.call(token, DATASETS, 'DeleteDataset', { ownerSlug: user, datasetSlug: dataset });
  }
}
