import React, { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import toast from 'react-hot-toast';
import { useStore } from '../../app/stores/store';
import { MonolayerJob } from '../../app/models/job';
import { MONOLAYER_DESCRIPTION, isMonolayerAvailable, supportsCircles } from '../../app/helpers/monolayer';
import MonolayerJobForm from './monolayer-job-form';

interface RunMonolayerProps {
	onJobSubmitted?: () => void;
}

const RunMonolayer: React.FC<RunMonolayerProps> = ({ onJobSubmitted }) => {
	const { jobStore } = useStore();
	const [isLoading, setIsLoading] = useState(true);

	useEffect(() => { jobStore.loadToolVersions().finally(() => setIsLoading(false)); }, [jobStore]);

	const handleSubmit = async (job: MonolayerJob) => {
		try {
			const { confirmed } = await jobStore.submitMonolayerJob(job);
			if (confirmed) toast.success('Monolayer job submitted successfully');
			else toast('The server has not confirmed your job yet. It stays in your job list while we check.', { duration: 10000 });
			if (onJobSubmitted) onJobSubmitted();
		} catch (error: any) {
			toast.error(error.message, { duration: 10000 });
		}
	};

	if (!isMonolayerAvailable(jobStore.toolVersions))
		return isLoading ? null : <p className="text-gray-500">This analysis is not available at the moment.</p>;

	return (
		<div>
			<p className="text-gray-500 mb-6">{MONOLAYER_DESCRIPTION}</p>
			<MonolayerJobForm onSubmit={handleSubmit} circlesAvailable={supportsCircles(jobStore.toolVersions?.monolayerAnalysis)} />
		</div>
	);
};

export default observer(RunMonolayer);
