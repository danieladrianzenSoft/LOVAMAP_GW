import React, { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import toast from 'react-hot-toast';
import { useStore } from '../../app/stores/store';
import { BiomatchaJob, GpuUsage, SegmentationJob } from '../../app/models/job';
import { SubmissionRefused } from '../../app/stores/jobStore';
import { isBiomatchaAvailable } from '../../app/helpers/segmentationMethods';
import SegmentationJobForm from './segmentation-job-form';

interface RunSegmentationProps {
	onJobSubmitted?: () => void;
}

const RunSegmentation: React.FC<RunSegmentationProps> = ({ onJobSubmitted }) => {
	const { jobStore } = useStore();

	const biomatchaAvailable = isBiomatchaAvailable(jobStore.toolVersions);
	const [gpuUsage, setGpuUsage] = useState<GpuUsage | null>();

	useEffect(() => { jobStore.loadToolVersions(); }, [jobStore]);
	useEffect(() => {
		if (biomatchaAvailable) jobStore.getGpuUsage().then(setGpuUsage);
	}, [biomatchaAvailable, jobStore]);

	const handleSubmit = async (job: SegmentationJob | BiomatchaJob): Promise<boolean> => {
		if (job.method === 'biomatcha') return submitBiomatcha(job);
		await submitGong(job);
		return true;
	};

	const submitBiomatcha = async (job: BiomatchaJob): Promise<boolean> => {
		try {
			const { confirmed } = await jobStore.submitBiomatchaJob(job);
			if (confirmed) toast.success('Segmentation job submitted successfully');
			else toast('The server has not confirmed your job yet. It stays in your job list while we check. Please do not submit it again.', { duration: 10000 });
			if (onJobSubmitted) onJobSubmitted();
			return true;
		} catch (error: any) {
			toast.error(error.message, { duration: 10000 });
			return !(error instanceof SubmissionRefused);
		}
	};

	const submitGong = async (job: SegmentationJob) => {
		try {
			const result = await jobStore.submitSegmentationJob(job);
			if (result) {
				toast.success('Segmentation job submitted successfully');
				if (onJobSubmitted) onJobSubmitted();
			} else {
				toast.error('Failed to submit segmentation job');
			}
		} catch (error: any) {
			// Surface the API error message to the user
			const msg = error?.message || error?.Message || error?.statusText || '';

			// Parse [INPUT] errors from Core for user-friendly messages
			if (msg.includes('Missing required parameters')) {
				toast.error(msg.replace(/.*\[INPUT\]\s*Error:\s*/, ''));
			} else if (msg) {
				toast.error(msg);
			} else {
				toast.error('Failed to submit segmentation job. Please try again.');
			}
		}
	};

	return (
		<div>
			<p className="text-gray-500 mb-6">
				Segment particles from a 3D microscopy image into voxelized particle data. The output can be used directly as input for a LOVAMAP pore-network analysis.
			</p>
			<SegmentationJobForm
				onSubmit={handleSubmit}
				biomatchaAvailable={biomatchaAvailable}
				gongVersion={jobStore.toolVersions?.particleSegmentation}
				biomatchaVersion={jobStore.toolVersions?.biomatcha?.version}
				gpuUsage={gpuUsage}
			/>
		</div>
	);
};

export default observer(RunSegmentation);
