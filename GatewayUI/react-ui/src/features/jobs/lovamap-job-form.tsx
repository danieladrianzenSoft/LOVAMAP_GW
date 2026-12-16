import React, { useCallback, useEffect, useState } from 'react';
import { FaCheckCircle } from 'react-icons/fa';
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import { validateLovamapFile, LovamapFileValidation } from '../../app/helpers/lovamapFileValidation';
import { Job, JobForList, LovamapFromSourceJob } from '../../app/models/job';
import { Preview3D } from './preview3d';
import { formatDate } from '../../app/utils/format-date';
import { Busy, DropArea, FileLine, FormPanel, FormRow, Note, SubmitRow, Toggle, inputClass, radioClass } from './job-form-parts';

interface Props {
	segmentationJobs: JobForList[];
	onUploadSubmit: (job: Job) => Promise<void>;
	onSourceSubmit: (job: LovamapFromSourceJob) => Promise<void>;
}

const ACCEPTED_FILES = {
	'application/json': ['.json'],
	'text/plain': ['.dat', '.txt'],
};

const CLUSTER_EXTERIOR_PORES_HELP =
	'Merges boundary pores connected through surface pathways into a single pore. ' +
	'Can give a more realistic picture near the domain boundary, but produces a few ' +
	'very large merged pores that can skew size statistics.';

const LovamapJobForm: React.FC<Props> = ({ segmentationJobs, onUploadSubmit, onSourceSubmit }) => {
	const hasSegJobs = segmentationJobs.length > 0;

	// Mode: 'source' or 'upload'
	const [mode, setMode] = useState<'source' | 'upload'>(hasSegJobs ? 'source' : 'upload');

	// Selected segmentation job
	const [selectedJob, setSelectedJob] = useState<JobForList | null>(
		hasSegJobs ? segmentationJobs[0] : null
	);

	// When segmentation jobs load asynchronously, sync mode + selection
	useEffect(() => {
		if (segmentationJobs.length > 0 && !selectedJob) {
			setSelectedJob(segmentationJobs[0]);
			setMode('source');
		}
	}, [segmentationJobs, selectedJob]);

	// Upload state
	const [file, setFile] = useState<File | null>(null);
	const [validation, setValidation] = useState<LovamapFileValidation | null>(null);
	const [isValidating, setIsValidating] = useState(false);

	// Shared state
	const [isSubmitting, setIsSubmitting] = useState(false);

	// Upload-only: dx for .dat/.txt files
	const [uploadDx, setUploadDx] = useState<number>(4.0);

	// Shared options
	const [generateMesh, setGenerateMesh] = useState(true);
	const [clusterExteriorPores, setClusterExteriorPores] = useState(false);

	const handleFile = useCallback(async (selectedFile: File) => {
		setFile(selectedFile);
		setValidation(null);
		setIsValidating(true);
		try {
			const result = await validateLovamapFile(selectedFile);
			setValidation(result);
		} catch (err) {
			console.error('Validation failed:', err);
			setValidation({ valid: false, error: 'Unexpected validation error.' });
		} finally {
			setIsValidating(false);
		}
	}, []);

	const handleClear = () => {
		setFile(null);
		setValidation(null);
	};

	const handleModeSwitch = (newMode: 'source' | 'upload') => {
		setMode(newMode);
		if (newMode === 'source') {
			setFile(null);
			setValidation(null);
		}
	};

	const handleSubmit = async () => {
		setIsSubmitting(true);
		try {
			if (mode === 'upload') {
				if (!file || !validation || !validation.valid) return;
				const ext = file.name.toLowerCase().split('.').pop();
				const needsDx = ext === 'dat' || ext === 'txt';
				const job: Job = {
					csvFile: null,
					datFile: needsDx ? file : null,
					jsonFile: ext === 'json' ? file : null,
					jobId: crypto.randomUUID(),
					dx: needsDx ? uploadDx : undefined,
					scaffoldGroupId: 0,
					clusterExteriorPores: clusterExteriorPores || undefined,
				};
				await onUploadSubmit(job);
			} else {
				if (!selectedJob) return;
				await onSourceSubmit({
					sourceJobId: selectedJob.id,
					generateMesh,
					clusterExteriorPores: clusterExteriorPores || undefined,
				});
			}
		} finally {
			setIsSubmitting(false);
		}
	};

	const extension = file?.name.toLowerCase().split('.').pop();
	const needsDx = extension === 'dat' || extension === 'txt';
	const formatSize = (size: number | number[]) => (Array.isArray(size) ? size.join(' x ') : size);
	const fileDetails = !validation?.valid || isValidating ? []
		: validation.type === 'dat' ? [`${validation.particleCount.toLocaleString()} particles`]
			: [
				validation.beadCount != null && `${validation.beadCount.toLocaleString()} particles`,
				`domain ${formatSize(validation.domainSize)}`,
				`voxel size ${formatSize(validation.voxelSize)}`,
			];

	const canSubmitUpload = file && validation?.valid && !isValidating && !isSubmitting;
	const canSubmitSource = mode === 'source' && selectedJob && !isSubmitting;

	const formatJobLabel = (job: JobForList) =>
		`${job.fileName || 'Segmentation'} — ${formatDate(job.submittedAt)} — ${job.id.substring(0, 8)}`;

	return (
		<FormPanel>
			<FormRow label="Particle data">
				<fieldset disabled={isSubmitting} className="grid gap-4 md:grid-cols-2">
					<legend className="sr-only">Particle data</legend>
					<label className={`flex items-start gap-3 ${hasSegJobs ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
						<input
							type="radio"
							name="lovamap-input-mode"
							checked={mode === 'source'}
							onChange={() => handleModeSwitch('source')}
							disabled={!hasSegJobs}
							className={radioClass}
						/>
						<span className="space-y-1">
							<span className="block font-medium text-gray-800">From a segmentation job</span>
							<span className="block text-xs text-gray-500">
								{hasSegJobs ? 'Use the result of a job you already ran.' : 'You have no completed segmentation jobs yet.'}
							</span>
						</span>
					</label>
					<label className="flex cursor-pointer items-start gap-3">
						<input
							type="radio"
							name="lovamap-input-mode"
							checked={mode === 'upload'}
							onChange={() => handleModeSwitch('upload')}
							className={radioClass}
						/>
						<span className="space-y-1">
							<span className="block font-medium text-gray-800">Upload a file</span>
							<span className="block text-xs text-gray-500">Use your own .json, .dat or .txt file.</span>
						</span>
					</label>
				</fieldset>
			</FormRow>

			{mode === 'source' && hasSegJobs && (
				<>
					<FormRow label="Job">
						<Listbox value={selectedJob} onChange={setSelectedJob}>
							<div className="relative">
								<ListboxButton className="relative w-full cursor-pointer rounded-md border border-gray-200 bg-white py-2 pl-3 pr-10 text-left text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-link-100 transition">
									<span className="block truncate">
										{selectedJob ? formatJobLabel(selectedJob) : 'Select a job...'}
									</span>
									<span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3">
										<svg className="h-4 w-4 text-gray-400" viewBox="0 0 20 20" fill="currentColor">
											<path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 10.17l3.71-2.94a.75.75 0 111.04 1.08l-4.23 3.35a.75.75 0 01-.94 0L5.21 8.31a.75.75 0 01.02-1.1z" clipRule="evenodd" />
										</svg>
									</span>
								</ListboxButton>
								<ListboxOptions className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md bg-white border border-gray-200 shadow-lg focus:outline-none">
									{segmentationJobs.map((job) => (
										<ListboxOption
											key={job.id}
											value={job}
											className={({ active, selected }) =>
												`relative cursor-pointer select-none py-2.5 pl-3 pr-9 text-sm ${
													selected ? 'bg-gray-100 font-medium' : active ? 'bg-gray-50' : 'text-gray-700'
												}`
											}
										>
											{({ selected }) => (
												<>
													<span className={`block truncate ${selected ? 'font-medium' : ''}`}>
														{formatJobLabel(job)}
													</span>
													{selected && (
														<span className="absolute inset-y-0 right-0 flex items-center pr-3 text-link-200">
															<FaCheckCircle className="w-3.5 h-3.5" />
														</span>
													)}
												</>
											)}
										</ListboxOption>
									))}
								</ListboxOptions>
							</div>
						</Listbox>
					</FormRow>
					<FormRow label="Options">
						<div className="space-y-4">
							<Toggle label="Generate mesh" checked={generateMesh} onChange={setGenerateMesh} />
							<Toggle label="Cluster exterior pores" checked={clusterExteriorPores} onChange={setClusterExteriorPores}>
								<Note>{CLUSTER_EXTERIOR_PORES_HELP}</Note>
							</Toggle>
						</div>
					</FormRow>
					<SubmitRow label="Submit LOVAMAP job" isSubmitting={isSubmitting} disabled={!canSubmitSource} onClick={handleSubmit} />
				</>
			)}

			{mode === 'upload' && (
				<FormRow label="File">
					{!file ? (
						<>
							<div>
								<span className="font-medium">Requirements:</span> one of these
								<ul className="mt-1 list-inside list-disc space-y-0.5">
									<li>.json: voxelized particle data, such as a particle segmentation result</li>
									<li>.dat or .txt: one row per spherical particle, with x, y, z and radius (µm)</li>
								</ul>
							</div>
							<DropArea accept={ACCEPTED_FILES} onFile={handleFile}>Drop a .json, .dat or .txt file here, or click to select one</DropArea>
						</>
					) : (
						<>
							<FileLine file={file} details={fileDetails} onClear={handleClear} disabled={isSubmitting} />
							{isValidating && <Busy>Checking the file...</Busy>}
							{validation && !validation.valid && !isValidating && <Note tone="error">{validation.error}</Note>}
							{validation?.valid && !isValidating && needsDx && <div className="pt-2"><Preview3D file={file} /></div>}
						</>
					)}
				</FormRow>
			)}

			{mode === 'upload' && file && validation?.valid && !isValidating && (
				<>
					{needsDx && (
						<FormRow label="Voxel size">
							<label htmlFor="uploadDx" className="mb-1 block text-xs text-gray-500">dx</label>
							<input
								id="uploadDx"
								type="number"
								step="0.1"
								min="0.01"
								value={uploadDx}
								onChange={(e) => setUploadDx(parseFloat(e.target.value) || 4)}
								className={inputClass()}
							/>
						</FormRow>
					)}
					<FormRow label="Options">
						<Toggle label="Cluster exterior pores" checked={clusterExteriorPores} onChange={setClusterExteriorPores}>
							<Note>{CLUSTER_EXTERIOR_PORES_HELP}</Note>
						</Toggle>
					</FormRow>
					<SubmitRow label="Submit LOVAMAP job" isSubmitting={isSubmitting} disabled={!canSubmitUpload} onClick={handleSubmit} />
				</>
			)}
		</FormPanel>
	);
};

export default LovamapJobForm;
