import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import JSZip from 'jszip';
import prisma from '../../config/database';
import { ApiError } from '../../middleware';
import { Metamodel, Model } from '../../../../shared/types';
import {
  RunNotebook, RunValues, findRunNotebook, prepareRunNotebook, runValueProblem,
} from '../../../../shared/run-notebook';
import { contentHash } from '../lifecycle/canonical';
import { notificationService } from '../notification.service';
import { headlessPipelineService } from '../pipeline/headless-pipeline.service';
import { KaggleProvider } from './kaggle.provider';
import { CloudProvider, ProviderAccessError, ProviderRequestError } from './provider';
import { GeneratedFileTrace, analyzeRun, parseObservationLog } from './run-report';
import { open, seal } from './secret-box';

const RECORDING = 'observations.jsonl';
const AUTHORED = 'authored.jsonl';
const REPORT_KIND = 'spatialdsl.twin-report';
const ACTIVE = ['PREPARING', 'QUEUED', 'RUNNING'] as const;
const MAX_ACTIVE_PER_USER = 2;
const PREPARE_LIMIT_MS = 15 * 60 * 1000;
const QUEUE_LIMIT_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 20_000;

export interface CloudRunInput {
  modelId?: unknown;
  title?: unknown;
  files?: unknown;
  settings?: unknown;
}

interface InputFile {
  filename: string;
  content: string;
  kind?: string;
}

/** What an active run needs, so that a restart of the server does not lose it. */
interface StoredInput {
  notebook: RunNotebook;
  content: string;
  model: Model;
  metamodel: Metamodel;
  generatedFiles: GeneratedFileTrace[];
}

const SUMMARY = {
  id: true, provider: true, status: true, modelId: true, title: true, url: true, message: true, reportFileIds: true,
  createdAt: true, finishedAt: true, createdBy: { select: { id: true, email: true } },
} as const;

const asFiles = (value: unknown): InputFile[] => {
  if (!Array.isArray(value) || value.length === 0) throw new ApiError(400, 'Generate the files first');
  const names = new Set<string>();
  value.forEach(file => {
    const name = file?.filename;
    if (typeof name !== 'string' || typeof file.content !== 'string') throw new ApiError(400, 'Each file needs a filename and content');
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) {
      throw new ApiError(400, `Generated output path is unsafe: ${name}`);
    }
    if (names.has(name)) throw new ApiError(400, `Two files have the name ${name}`);
    names.add(name);
  });
  return value;
};

const folderOf = (name: string): string => name.slice(0, name.lastIndexOf('/') + 1);

export class CloudRunService {
  private readonly providers: Map<string, CloudProvider>;
  private polling = false;

  constructor(providers: CloudProvider[]) {
    this.providers = new Map(providers.map(provider => [provider.name, provider]));
  }

  private provider(name: string): CloudProvider {
    const provider = this.providers.get(name);
    if (!provider) throw new ApiError(404, `Studio has no cloud service with the name ${name}`);
    return provider;
  }

  private async access(userId: string, name: string): Promise<{ provider: CloudProvider; token: string; username: string }> {
    const provider = this.provider(name);
    const account = await prisma.cloudAccount.findUnique({ where: { userId_provider: { userId, provider: name } } });
    if (!account) throw new ProviderAccessError('No API token is saved.');
    try {
      return { provider, token: open(account.tokenCipher), username: account.username };
    } catch {
      throw new ProviderAccessError('Studio cannot read the saved API token.');
    }
  }

  async account(userId: string, name: string): Promise<{ connected: boolean; username?: string; gpuSecondsLeft?: number; problem?: string }> {
    this.provider(name);
    const saved = await prisma.cloudAccount.findUnique({ where: { userId_provider: { userId, provider: name } }, select: { username: true } });
    if (!saved) return { connected: false };
    try {
      const { provider, token } = await this.access(userId, name);
      return { connected: true, ...await provider.account(token) };
    } catch (error) {
      if (error instanceof ProviderAccessError) return { connected: false, username: saved.username, problem: error.message };
      return { connected: true, username: saved.username };
    }
  }

  async connect(userId: string, name: string, token: unknown) {
    const provider = this.provider(name);
    const text = typeof token === 'string' ? token.trim() : '';
    if (!text || text.length > 500 || /\s/.test(text)) throw new ApiError(400, 'Paste the API token');
    let account;
    try {
      account = await provider.account(text);
    } catch (error) {
      if (error instanceof ProviderAccessError) throw new ApiError(400, error.message);
      throw new ApiError(502, 'The service does not answer now. Try again later.');
    }
    const data = { username: account.username, tokenCipher: seal(text) };
    await prisma.cloudAccount.upsert({
      where: { userId_provider: { userId, provider: name } }, create: { userId, provider: name, ...data }, update: data,
    });
    return { connected: true, ...account };
  }

  async disconnect(userId: string, name: string): Promise<void> {
    this.provider(name);
    const active = await prisma.cloudRun.count({ where: { createdById: userId, provider: name, status: { in: [...ACTIVE] } } });
    if (active > 0) throw new ApiError(409, 'A run is active. Wait for its end or stop it, then remove the token.');
    await prisma.cloudAccount.deleteMany({ where: { userId, provider: name } });
  }

  list(projectId: string) {
    return prisma.cloudRun.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: 20, select: SUMMARY });
  }

  async start(projectId: string, userId: string, name: string, input: CloudRunInput) {
    const files = asFiles(input.files);
    const title = typeof input.title === 'string' ? input.title.trim().slice(0, 200) : '';
    if (!title || typeof input.modelId !== 'string') throw new ApiError(400, 'A run needs a title and a model');
    let notebook: RunNotebook | undefined;
    try {
      notebook = findRunNotebook(files);
    } catch (error) {
      throw new ApiError(400, (error as Error).message);
    }
    if (!notebook) throw new ApiError(400, 'The generated files have no run notebook (.ipynb)');
    const given = (typeof input.settings === 'object' && input.settings !== null ? input.settings : {}) as Record<string, unknown>;
    const values: RunValues = {};
    notebook.settings.forEach(setting => {
      const problem = runValueProblem(setting, given[setting.name]);
      if (problem) throw new ApiError(400, problem);
      values[setting.name] = given[setting.name] as RunValues[string];
    });

    const { model, metamodel } = await headlessPipelineService.loadModelContext(projectId, input.modelId);
    const { provider, token, username } = await this.access(userId, name).catch(error => {
      throw error instanceof ProviderAccessError ? new ApiError(409, `${error.message} Save it again.`) : error;
    });
    const active = await prisma.cloudRun.count({ where: { createdById: userId, status: { in: [...ACTIVE] } } });
    if (active >= MAX_ACTIVE_PER_USER) throw new ApiError(409, `You have ${active} active runs. Wait for the end of one, or stop one.`);

    const zip = new JSZip();
    files.forEach(file => zip.file(file.filename, file.content, { base64: file.kind === 'packed' }));
    const bundle = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const source = files.find(file => file.filename === notebook!.filename)!.content;
    const stored: StoredInput = {
      notebook,
      content: prepareRunNotebook(notebook.filename, source, values, provider.folders),
      model,
      metamodel,
      generatedFiles: files.map(({ filename, content }) => ({
        filename, contentHash: contentHash({ filename, content }), templateName: filename,
      })),
    };
    const id = crypto.randomUUID();
    const remoteRef = `${username}/studio-run-${id.slice(0, 13)}`;
    await this.remote(() => provider.upload(token, remoteRef, bundle));
    const run = await prisma.cloudRun.create({
      data: {
        id, projectId, createdById: userId, provider: name, modelId: model.id, title, remoteRef,
        input: stored as unknown as Prisma.InputJsonValue,
      },
      select: SUMMARY,
    });
    setTimeout(() => { void this.poll(); }, 5000).unref();
    return run;
  }

  /** Changes an error of the service into one that the user can read. */
  private async remote<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ProviderAccessError) throw new ApiError(409, `${error.message} Save a new one.`);
      if (error instanceof ProviderRequestError) throw new ApiError(409, error.message);
      console.error('Cloud service failed:', error);
      throw new ApiError(502, 'The service does not answer now. Try again later.');
    }
  }

  async stop(projectId: string, userId: string, runId: string) {
    const run = await prisma.cloudRun.findFirst({ where: { id: runId, projectId } });
    if (!run) throw new ApiError(404, 'Run not found');
    if (run.createdById !== userId) throw new ApiError(403, 'Only the user who started a run can stop it');
    const claimed = await this.finish(run.id, { status: 'CANCELLED', message: 'You stopped the run.' });
    if (!claimed) throw new ApiError(409, 'This run is already complete');
    const { provider, token } = await this.access(userId, run.provider);
    if (run.status !== 'PREPARING') {
      await this.remote(() => provider.stop(token, run.remoteRef).catch(error => {
        // The service refuses when the run is not there yet. The poll that starts it stops it then.
        if (!(error instanceof ProviderRequestError)) throw error;
      }));
    }
    await this.clean(run, provider, token);
    return prisma.cloudRun.findUnique({ where: { id: run.id }, select: SUMMARY });
  }

  /** Ends a run one time only, also when a stop and a poll come together. */
  private async finish(
    id: string, data: { status: 'SUCCEEDED' | 'FAILED' | 'CANCELLED'; message?: string; reportFileIds?: string[] },
    client: Prisma.TransactionClient = prisma
  ): Promise<boolean> {
    const { count } = await client.cloudRun.updateMany({
      where: { id, status: { in: [...ACTIVE] } }, data: { ...data, input: Prisma.DbNull, finishedAt: new Date() },
    });
    return count === 1;
  }

  private async clean(run: { id: string; remoteRef: string }, provider: CloudProvider, token: string): Promise<void> {
    await provider.removeInput(token, run.remoteRef)
      .catch(error => console.error(`Cloud run ${run.id}: the uploaded files stay at ${provider.name}:`, error.message));
  }

  private async fail(run: { id: string; createdById: string; projectId: string; title: string }, message: string): Promise<void> {
    if (!await this.finish(run.id, { status: 'FAILED', message })) return;
    await notificationService.send(run.createdById, {
      severity: 'error', title: `The run of ${run.title} failed`, message: message.split('\n')[0], link: `/projects/${run.projectId}/simulation-results`,
    });
  }

  /** Looks at each active run one time. Runs that the service did not answer for stay active. */
  async poll(now: Date = new Date()): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const runs = await prisma.cloudRun.findMany({ where: { status: { in: [...ACTIVE] } }, orderBy: { createdAt: 'asc' } });
      for (const run of runs) {
        try {
          await this.advance(run, now);
        } catch (error) {
          if (error instanceof ProviderAccessError) await this.fail(run, error.message);
          else if (error instanceof ProviderRequestError) {
            await this.fail(run, error.message);
            const { provider, token } = await this.access(run.createdById, run.provider);
            await this.clean(run, provider, token);
          } else console.error(`Cloud run ${run.id}: no answer, Studio tries again:`, error);
        }
      }
    } catch (error) {
      console.error('Cloud runs could not be read:', error);
    } finally {
      this.polling = false;
    }
  }

  private async advance(run: Prisma.CloudRunGetPayload<object>, now: Date): Promise<void> {
    const { provider, token } = await this.access(run.createdById, run.provider);
    const input = run.input as unknown as StoredInput;
    const age = now.getTime() - run.createdAt.getTime();
    if (run.status === 'PREPARING') {
      const files = await provider.inputState(token, run.remoteRef);
      if (files.state === 'complete') {
        // Two servers can poll at the same time during a deploy. Only the one that changes the status starts the run.
        const claimed = await prisma.cloudRun.updateMany({ where: { id: run.id, status: 'PREPARING' }, data: { status: 'QUEUED' } });
        if (claimed.count === 0) return;
        let url: string;
        try {
          url = await provider.start(token, run.remoteRef, input.notebook, input.content);
        } catch (error) {
          if (!(error instanceof ProviderRequestError)) {
            await prisma.cloudRun.updateMany({ where: { id: run.id, status: 'QUEUED' }, data: { status: 'PREPARING' } });
          }
          throw error;
        }
        const { count } = await prisma.cloudRun.updateMany({ where: { id: run.id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { url } });
        // The user stopped the run while it started.
        if (count === 0) await provider.stop(token, run.remoteRef);
      } else if (files.state === 'failed' || age > PREPARE_LIMIT_MS) {
        await this.fail(run, files.state === 'failed' ? files.message : 'The service did not store the generated files in time.');
        await this.clean(run, provider, token);
      }
      return;
    }

    const remote = await provider.runState(token, run.remoteRef);
    if (remote.state === 'running') {
      if (run.status !== 'RUNNING') await prisma.cloudRun.updateMany({ where: { id: run.id, status: 'QUEUED' }, data: { status: 'RUNNING' } });
      return;
    }
    if (remote.state === 'queued' || remote.state === 'preparing') {
      if (age <= QUEUE_LIMIT_MS) return;
      await this.fail(run, 'The service did not start the run in 24 hours.');
      await provider.stop(token, run.remoteRef);
    } else if (remote.state === 'complete') {
      await this.importResults(run, input, provider, token);
    } else if (remote.state === 'cancelled') {
      await this.finish(run.id, { status: 'CANCELLED', message: 'The run was stopped at the service.' });
    } else if (remote.state === 'failed') {
      const log = await provider.logTail(token, run.remoteRef).catch(() => '');
      await this.fail(run, [remote.message, log].filter(Boolean).join('\n'));
    }
    await this.clean(run, provider, token);
  }

  private async importResults(
    run: Prisma.CloudRunGetPayload<object>, input: StoredInput, provider: CloudProvider, token: string
  ): Promise<void> {
    const files = await provider.results(token, run.remoteRef, name => [RECORDING, AUTHORED].includes(name.slice(folderOf(name).length)));
    const recordings = files.filter(file => file.name.endsWith(RECORDING)).sort((left, right) => left.name.localeCompare(right.name));
    if (recordings.length === 0) {
      await this.fail(run, `The run is complete, but it wrote no ${RECORDING} in the results folder.`);
      return;
    }
    const hashes = { modelHash: contentHash(input.model), metamodelHash: contentHash(input.metamodel) };
    let reports;
    try {
      reports = recordings.map(recording => {
        const folder = folderOf(recording.name);
        const authored = files.find(file => file.name === `${folder}${AUTHORED}`) || files.find(file => file.name === AUTHORED);
        const { report } = analyzeRun({
          model: input.model,
          metamodel: input.metamodel,
          ...hashes,
          generatedFiles: input.generatedFiles,
          observations: parseObservationLog(recording.data.toString('utf8'), recording.name),
          ...(authored ? { authored: parseObservationLog(authored.data.toString('utf8'), authored.name) } : {}),
        });
        const part = folder.replace(/\/$/, '').replace(/[^\p{L}\p{N}_-]+/gu, ' ').trim();
        return { filename: `${run.title}${part ? ` (${part})` : ''}.json`, data: Buffer.from(JSON.stringify(report)) };
      });
    } catch (error) {
      await this.fail(run, `Studio cannot read the recording. ${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    const saved = await prisma.$transaction(async tx => {
      const reportFileIds: string[] = [];
      for (const report of reports) {
        const file = await this.saveReport(tx, {
          ...report, projectId: run.projectId, userId: run.createdById,
          metadata: { kind: REPORT_KIND, modelId: run.modelId, cloudRunId: run.id },
        });
        reportFileIds.push(file.id);
      }
      if (await this.finish(run.id, { status: 'SUCCEEDED', reportFileIds }, tx)) return reportFileIds;
      await tx.storedFile.deleteMany({ where: { id: { in: reportFileIds } } });
      return undefined;
    });
    if (!saved) return;
    await notificationService.send(run.createdById, {
      severity: 'success',
      title: `The run of ${run.title} is ready`,
      message: reports.length === 1 ? 'Open the report and play the recording.' : `Open the ${reports.length} reports and play the recordings.`,
      link: `/projects/${run.projectId}/simulation-results?report=${saved[0]}`,
    });
  }

  /** Makes a report from a recording that the user has, of a run on any machine. */
  async importRecording(projectId: string, userId: string, input: { modelId?: unknown; title?: unknown; recording?: unknown }) {
    const title = typeof input.title === 'string' ? input.title.trim().slice(0, 200) : '';
    if (!title || typeof input.modelId !== 'string' || typeof input.recording !== 'string') {
      throw new ApiError(400, 'A recording needs a title, a model and its text');
    }
    const { model, metamodel } = await headlessPipelineService.loadModelContext(projectId, input.modelId);
    let report;
    try {
      ({ report } = analyzeRun({
        model, metamodel, modelHash: contentHash(model), metamodelHash: contentHash(metamodel), generatedFiles: [],
        observations: parseObservationLog(input.recording, title),
      }));
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Studio cannot read the recording');
    }
    return this.saveReport(prisma, {
      filename: `${title}.json`, data: Buffer.from(JSON.stringify(report)), projectId, userId, metadata: { kind: REPORT_KIND, modelId: model.id },
    });
  }

  private saveReport(client: Prisma.TransactionClient, report: {
    filename: string; data: Buffer; projectId: string; userId: string; metadata: Prisma.InputJsonObject;
  }) {
    return client.storedFile.create({
      data: { ...report, mimetype: 'application/json', size: report.data.length, type: 'other' },
      select: { id: true, filename: true, createdAt: true, metadata: true },
    });
  }

  startPolling(): void {
    setInterval(() => { void this.poll(); }, POLL_MS).unref();
    void this.poll();
  }
}

export const cloudRunService = new CloudRunService([new KaggleProvider()]);
