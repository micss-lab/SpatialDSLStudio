import { KaggleProvider } from '../../services/cloud-run/kaggle.provider';
import { ProviderAccessError, ProviderRequestError } from '../../services/cloud-run/provider';

const provider = new KaggleProvider();
const fetchMock = jest.spyOn(global, 'fetch');
const answer = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const refusal = (status: number, message: string) => answer({ error: { code: status, message } }, status);
const sent = (index: number) => {
  const [url, init] = fetchMock.mock.calls[index];
  return { method: String(url).split('/').pop(), body: JSON.parse(String(init!.body)) };
};

beforeEach(() => fetchMock.mockReset());
afterAll(() => fetchMock.mockRestore());

describe('Kaggle', () => {
  it('names the account and the GPU time that is left', async () => {
    fetchMock.mockResolvedValueOnce(answer({ active: true, username: 'ada' }))
      .mockResolvedValueOnce(answer({ gpuQuota: { timeUsed: '3600s', totalTimeAllowed: '108000s' } }));

    expect(await provider.account('t')).toEqual({ username: 'ada', gpuSecondsLeft: 104400 });
  });

  it.each([[() => refusal(404, 'Not found')], [() => refusal(401, 'No')], [() => answer({ active: false })]])('refuses a wrong token', async response => {
    fetchMock.mockResolvedValueOnce(response());

    await expect(provider.account('t')).rejects.toBeInstanceOf(ProviderAccessError);
  });

  it('starts a private notebook on the GPU of the notebook', async () => {
    fetchMock.mockResolvedValueOnce(answer({ url: 'https://www.kaggle.com/code/ada/run' }));
    const notebook = { filename: 'a.ipynb', settings: [], timeoutMinutes: 30, gpu: true, accelerator: 'nvidiaTeslaT4', internet: true };

    expect(await provider.start('t', 'ada/run', notebook, '{}')).toBe('https://www.kaggle.com/code/ada/run');
    expect(sent(0)).toMatchObject({
      method: 'SaveKernel',
      body: { slug: 'ada/run', isPrivate: true, enableGpu: true, enableInternet: true, machineShape: 'NvidiaTeslaT4', sessionTimeoutSeconds: 1800, datasetDataSources: ['ada/run-files'] },
    });
  });

  it('reads the states, with no status for a queued run', async () => {
    const states = [];
    for (const body of [{}, { status: 'RUNNING' }, { status: 'COMPLETE' }, { status: 'ERROR' }, { status: 'CANCEL_ACKNOWLEDGED' }]) {
      fetchMock.mockResolvedValueOnce(answer(body));
      states.push((await provider.runState('t', 'ada/run')).state);
    }

    expect(states).toEqual(['queued', 'running', 'complete', 'failed', 'cancelled']);
  });

  it('waits for a new dataset that Kaggle does not show yet', async () => {
    fetchMock.mockResolvedValueOnce(refusal(403, 'Permission denied')).mockResolvedValueOnce(answer({ status: 'READY' }));

    expect(await provider.inputState('t', 'ada/run')).toEqual({ state: 'preparing' });
    expect(await provider.inputState('t', 'ada/run')).toEqual({ state: 'complete' });
  });

  it('downloads the wanted files of all pages, without the token', async () => {
    fetchMock.mockResolvedValueOnce(answer({ files: [{ url: 'https://files/1', fileName: 'results/a/observations.jsonl' }, { url: 'https://files/2', fileName: 'results/a/sim.log' }], nextPageToken: 'p' }))
      .mockResolvedValueOnce(answer({ files: [{ url: 'https://files/3', fileName: 'results/observations.jsonl' }, { url: 'https://files/4', fileName: 'observations.jsonl' }] }))
      .mockResolvedValueOnce(answer('one')).mockResolvedValueOnce(answer('two'));

    const files = await provider.results('t', 'ada/run', name => name.endsWith('observations.jsonl'));

    expect(files.map(file => [file.name, file.data.toString()])).toEqual([['a/observations.jsonl', 'one'], ['observations.jsonl', 'two']]);
    expect(fetchMock.mock.calls[2][1]).not.toHaveProperty('headers');
  });

  it('shows the last lines of the log, not the noise of the notebook tool', async () => {
    const log = JSON.stringify([{ data: '0.00s - Debugger warning: frozen\n' }, { data: '\u001b[31mSetup ' }, { data: 'failed\u001b[0m\n' }]);
    fetchMock.mockResolvedValueOnce(answer({ log }));

    expect(await provider.logTail('t', 'ada/run')).toBe('Setup failed');
  });

  it('separates a refusal from a service that does not answer', async () => {
    fetchMock.mockResolvedValueOnce(refusal(400, 'Too large')).mockResolvedValueOnce(answer('<html>', 503));

    await expect(provider.runState('t', 'ada/run')).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(provider.runState('t', 'ada/run')).rejects.not.toBeInstanceOf(ProviderRequestError);
  });
});
