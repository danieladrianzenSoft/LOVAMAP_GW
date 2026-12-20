import { makeAutoObservable, runInAction } from "mobx";
import * as signalR from "@microsoft/signalr";
import agent from "../api/agent";
import { BiomatchaJob, GpuUsage, Job, JobDetailed, JobForList, JobOutput, LovamapFromSourceJob, MeshJob, MonolayerJob, Pagination, SaveLovamapResultRequest, SegmentationJob, ToolVersions } from "../models/job";
import { store } from "./store";
import { ParticleComparison, ParticleComparisonLink } from "../models/particleComparison";
import { isValidJob, isValidLink, readComparison, readList } from "../helpers/particleComparison";
import environment from "../environments/environment";
import { formatResetDate, isBiomatchaAvailable } from "../helpers/segmentationMethods";

/** The server answered that it did not accept the job. With any other error, the job may exist. */
export class SubmissionRefused extends Error {}

export default class JobStore {
	jobsRan: JobForList[] = [];
	pagination: Pagination | null = null;
	currentPage = 1;
	pageSize = 50;
	toolVersions: ToolVersions | null = null;
	private hubConnection: signalR.HubConnection | null = null;

	// Admin filters
	filterStatus = '';
	filterJobType = '';
	filterSearch = '';

	constructor() {
		makeAutoObservable(this)
	}

	setPage = (page: number) => {
		this.currentPage = page;
	};

	setFilterStatus = (value: string) => {
		this.filterStatus = value;
	};

	setFilterJobType = (value: string) => {
		this.filterJobType = value;
	};

	setFilterSearch = (value: string) => {
		this.filterSearch = value;
	};

	clearFilters = () => {
		this.filterStatus = '';
		this.filterJobType = '';
		this.filterSearch = '';
	};

	private toolVersionsRequest: Promise<void> | null = null;

	/** Asks core once, and again at later calls only while something is missing. */
	loadToolVersions = (): Promise<void> => {
		const isVersionMissing = isBiomatchaAvailable(this.toolVersions) && !this.toolVersions?.biomatcha?.version;
		if (this.toolVersions && !isVersionMissing) return Promise.resolve();

		// Several components ask when a page opens
		this.toolVersionsRequest ??= agent.Jobs.getToolVersions()
			.then((versions) => runInAction(() => {
				if (versions) this.toolVersions = versions;
			}))
			.finally(() => { this.toolVersionsRequest = null; });
		return this.toolVersionsRequest;
	};

	startConnection = () => {
		if (this.hubConnection) return;

		const hubUrl = environment.baseUrl.replace("/api", "") + "/hubs/job-status";
		this.hubConnection = new signalR.HubConnectionBuilder()
			.withUrl(hubUrl, {
				accessTokenFactory: () => store.commonStore.getAccessToken ?? "",
			})
			.withAutomaticReconnect()
			.build();

		this.hubConnection.on("JobStatusUpdated", (updatedJob: JobForList) => {
			runInAction(() => {
				const index = this.jobsRan.findIndex((j) => j.id === updatedJob.id);
				if (index !== -1) {
					this.jobsRan = [
						...this.jobsRan.slice(0, index),
						updatedJob,
						...this.jobsRan.slice(index + 1),
					];
				}
			});
		});

		this.hubConnection.start().catch((err) =>
			console.error("SignalR connection error:", err)
		);
	};

	stopConnection = () => {
		if (this.hubConnection) {
			this.hubConnection.stop();
			this.hubConnection = null;
		}
	};

	submitJob = async (
        job: Job,
    ): Promise<Job | null> => {
        try {
            const response = await agent.Jobs.submitJob(job);
			runInAction(() => {
				console.log(response.data);
			})
			return response.data;
        } catch (error) {
            console.error('Error uploading file for scaffold group:', error);
			return null;
        }
    };

	submitSegmentationJob = async (job: SegmentationJob): Promise<any | null> => {
		try {
			const response = await agent.Jobs.submitSegmentationJob(job);
			return response.data;
		} catch (error: any) {
			console.error('Error submitting segmentation job:', error);
			// Propagate the error message from the API response so the UI can display it
			const msg = error?.message || error?.Message || error?.statusText || 'Failed to submit segmentation job';
			throw new Error(msg);
		}
	};

	/**
	 * Returns whether core has confirmed the job. Throws SubmissionRefused if there is no job, and another
	 * error if there was no answer. Never repeats the request by itself, because every run is billed.
	 */
	submitBiomatchaJob = async (job: BiomatchaJob): Promise<{ confirmed: boolean }> => {
		try {
			const response = await agent.Jobs.submitBiomatchaJob(job);
			return { confirmed: response.statusCode !== 202 };
		} catch (error: any) {
			console.error('Error submitting BioMATCHA job:', error);
			// Answers of the gateway have a status. Network errors and error pages of a proxy do not.
			// After a 500, the job may have been sent already. The gateway uses 503 only if it was not.
			const status = error?.isAxiosError ? undefined : error?.statusCode ?? error?.status;
			if (typeof status === 'number' && (status < 500 || status === 503)) {
				const resetsAt = error.data?.resetsAt;
				const message = error.message || error.title || 'The job was not accepted.';
				throw new SubmissionRefused(resetsAt ? `${message} Your monthly limit resets on ${formatResetDate(resetsAt)}.` : message);
			}
			throw new Error(
				'The server did not answer. The job may have been submitted, so check your job list first. ' +
				'Submitting again without changes is safe: it will not start a second run.'
			);
		}
	};

	/** Returns whether core has confirmed the job. */
	submitMonolayerJob = async (job: MonolayerJob): Promise<{ confirmed: boolean }> => {
		try {
			const response = await agent.Jobs.submitMonolayerJob(job);
			return { confirmed: response.statusCode !== 202 };
		} catch (error: any) {
			console.error('Error submitting monolayer job:', error);
			const hasAnswer = !error?.isAxiosError && typeof error?.message === 'string' && error.message;
			throw new Error(hasAnswer ? error.message : 'The server did not answer. Please check your job list before you submit again.');
		}
	};

	getGpuUsage = async (): Promise<GpuUsage | null> => {
		try {
			return (await agent.Jobs.getGpuUsage()).data ?? null;
		} catch (error) {
			console.error('Error fetching GPU usage:', error);
			return null;
		}
	};

	getOutputs = async (jobId: string): Promise<JobOutput[]> => {
		try {
			return (await agent.Jobs.getOutputs(jobId)).data ?? [];
		} catch (error) {
			console.error('Error fetching output files:', error);
			return [];
		}
	};

	getOutputFile = async (jobId: string, name: string): Promise<Blob | null> => {
		try {
			return await agent.Jobs.getOutputFile(jobId, name);
		} catch (error) {
			console.error('Error fetching output file:', error);
			return null;
		}
	};

	submitMeshJob = async (job: MeshJob): Promise<any | null> => {
		try {
			const response = await agent.Jobs.submitMeshJob(job);
			return response.data;
		} catch (error) {
			console.error('Error submitting mesh job:', error);
			return null;
		}
	};

	submitLovamapFromSource = async (job: LovamapFromSourceJob): Promise<any | null> => {
		try {
			const response = await agent.Jobs.submitLovamapFromSource(job);
			return response.data;
		} catch (error) {
			console.error('Error submitting lovamap from source job:', error);
			return null;
		}
	};

	getUserJobs = async (): Promise<JobForList[] | null> => {
		try {
			const response = await agent.Jobs.getUserJobs(this.currentPage, this.pageSize);
			runInAction(() => {
				this.jobsRan = response.data;
				this.pagination = response.pagination;
			})
			return response.data;
		} catch (error) {
			console.error('Error fetching user jobs:', error);
			return null;
		}
	}

	getAllJobs = async (): Promise<JobForList[] | null> => {
		try {
			const filters: { status?: string; jobType?: string; search?: string } = {};
			if (this.filterStatus) filters.status = this.filterStatus;
			if (this.filterJobType) filters.jobType = this.filterJobType;
			if (this.filterSearch) filters.search = this.filterSearch;
			const response = await agent.Jobs.getAllJobs(this.currentPage, this.pageSize, filters);
			runInAction(() => {
				this.jobsRan = response.data;
				this.pagination = response.pagination;
			})
			return response.data;
		} catch (error) {
			console.error('Error fetching all jobs:', error);
			return null;
		}
	}

	/** Returns an error message, or null if the job was cancelled. */
	cancelJob = async (jobId: string): Promise<string | null> => {
		try {
			const response = await agent.Jobs.cancelJob(jobId);
			// 202: the final status follows, and can still be Completed
			const change = response.statusCode === 202 ? { cancelRequested: true } : { status: 'Stopped' };
			runInAction(() => {
				const index = this.jobsRan.findIndex((j) => j.id === jobId);
				if (index !== -1) {
					this.jobsRan = [
						...this.jobsRan.slice(0, index),
						{ ...this.jobsRan[index], ...change },
						...this.jobsRan.slice(index + 1),
					];
				}
			});
			return null;
		} catch (error: any) {
			console.error('Error cancelling job:', error);
			return error?.message || 'The job could not be cancelled.';
		}
	}

	getJobById = async (jobId: string): Promise<JobDetailed | null> => {
		try {
			return await agent.Jobs.getJobById(jobId);
		} catch (error) {
			console.error('Error fetching job by id:', error);
			return null;
		}
	}

	getJobResult = async (jobId: string): Promise<Blob | null> => {
		try {
			const data = await agent.Jobs.getJobResult(jobId);
			return data;
		} catch (error) {
			console.error('Error fetching job result:', error);
			return null;
		}
	}

	getJobResultAsJson = async (jobId: string): Promise<any | null> => {
		const blob = await this.getJobResult(jobId);
		if (!blob) return null;
		const text = await blob.text();
		return JSON.parse(text);
	}

	getMeshStatus = async (jobId: string) => {
		try {
			const response = await agent.Jobs.getMeshStatus(jobId);
			return response.data ?? null;
		} catch {
			return null;
		}
	}

	getJobMesh = async (jobId: string): Promise<Blob | null> => {
		try {
			const data = await agent.Jobs.getJobMesh(jobId);
			return data;
		} catch (error) {
			console.error('Error fetching job mesh:', error);
			return null;
		}
	}

	getJobParticleMesh = async (jobId: string): Promise<Blob | null> => {
		try {
			const data = await agent.Jobs.getJobParticleMesh(jobId);
			return data;
		} catch (error) {
			console.error('Error fetching job particle mesh:', error);
			return null;
		}
	}

	getJobLogs = async (jobId: string): Promise<Blob | null> => {
		try {
			return await agent.Jobs.getJobLogs(jobId);
		} catch (error) {
			console.error('Error fetching job logs:', error);
			return null;
		}
	}

	getPreviewList = async (jobId: string): Promise<{ jobId: string; files: string[] } | null> => {
		try {
			return await agent.Jobs.getPreviewList(jobId);
		} catch (error) {
			console.error('Error fetching preview list:', error);
			return null;
		}
	}

	getInputFile = async (jobId: string): Promise<Blob | null> => {
		try {
			return await agent.Jobs.getInputFile(jobId);
		} catch (error) {
			console.error('Error fetching input file:', error);
			return null;
		}
	}

	// Particle size comparison of a monolayer with 3D segmentations. The answers are checked, because an
	// unexpected one (such as the page that an older gateway sends for an unknown route) must not crash the page.

	/** Throws { message } if it cannot be loaded. */
	getParticleComparison = async (jobId: string): Promise<ParticleComparison> =>
		readComparison((await agent.Jobs.getParticleComparison(jobId))?.data);

	/** [] if they cannot be loaded: they are only extra information. */
	getComparisonLinks = async (jobId: string): Promise<ParticleComparisonLink[]> => {
		try {
			return readList<ParticleComparisonLink>((await agent.Jobs.getComparisonLinks(jobId))?.data, isValidLink);
		} catch (error) {
			console.error('Error fetching comparison links:', error);
			return [];
		}
	}

	/** [] if they cannot be loaded, so that the comparison can still be shown. */
	getComparisonCandidates = async (jobId: string): Promise<JobDetailed[]> => {
		try {
			return readList<JobDetailed>((await agent.Jobs.getComparisonCandidates(jobId))?.data, isValidJob);
		} catch (error) {
			console.error('Error fetching comparison candidates:', error);
			return [];
		}
	}

	linkForComparison = async (monolayerJobId: string, segmentationJobId: string): Promise<void> => {
		await agent.Jobs.linkForComparison(monolayerJobId, segmentationJobId);
	}

	unlinkFromComparison = async (monolayerJobId: string, segmentationJobId: string): Promise<void> => {
		await agent.Jobs.unlinkFromComparison(monolayerJobId, segmentationJobId);
	}

	getPreviewFile = async (jobId: string, filename: string): Promise<Blob | null> => {
		try {
			return await agent.Jobs.getPreviewFile(jobId, filename);
		} catch (error) {
			console.error('Error fetching preview file:', error);
			return null;
		}
	}

	saveJobAsScaffold = async (jobId: string, data: SaveLovamapResultRequest): Promise<{ scaffoldGroupId: number; scaffoldId: number } | null> => {
		try {
			const response = await agent.Jobs.saveJobAsScaffold(jobId, data);
			const d = response.data;
			if (!d) return null;
			return { scaffoldGroupId: d.scaffoldGroupId, scaffoldId: d.scaffoldId };
		} catch (error) {
			console.error('Error saving job as scaffold:', error);
			throw error;
		}
	}

	transferJob = async (jobId: string, targetUserId: string): Promise<boolean> => {
		try {
			await agent.Jobs.transferJob(jobId, targetUserId);
			return true;
		} catch (error) {
			console.error('Error transferring job:', error);
			return false;
		}
	}

	searchUsers = async (query: string): Promise<{ id: string; email: string }[]> => {
		try {
			return await agent.Jobs.searchUsers(query);
		} catch (error) {
			console.error('Error searching users:', error);
			return [];
		}
	}
}