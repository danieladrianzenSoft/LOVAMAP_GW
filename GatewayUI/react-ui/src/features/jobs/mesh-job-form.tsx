import React, { useState } from 'react';
import { MeshJob } from '../../app/models/job';
import { Choice, DropArea, FileLine, FormPanel, FormRow, SubmitRow } from './job-form-parts';

interface Props {
	onSubmit: (job: MeshJob) => Promise<void>;
}

const ACCEPTED_FILES = {
	'application/json': ['.json'],
	'text/csv': ['.csv'],
	'application/octet-stream': ['.dat'],
};

const MeshJobForm: React.FC<Props> = ({ onSubmit }) => {
	const [file, setFile] = useState<File | null>(null);
	const [meshWorkflow, setMeshWorkflow] = useState<'mesh_generation' | 'unite_meshes'>('mesh_generation');
	const [isSubmitting, setIsSubmitting] = useState(false);

	const handleSubmit = async () => {
		if (!file) return;
		setIsSubmitting(true);
		try {
			await onSubmit({ file, meshWorkflow });
		} finally {
			setIsSubmitting(false);
		}
	};

	return (
		<FormPanel>
			<FormRow label="Data file">
				{!file ? (
					<>
						<p><span className="font-medium">Requirements:</span> voxelized particle data (.json) or particle coordinates (.dat)</p>
						<DropArea accept={ACCEPTED_FILES} onFile={setFile}>Drop a .json or .dat file here, or click to select one</DropArea>
					</>
				) : (
					<FileLine file={file} onClear={() => setFile(null)} disabled={isSubmitting} />
				)}
			</FormRow>

			{file && (
				<>
					<FormRow label="Workflow">
						<Choice
							name="meshWorkflow"
							label="Workflow"
							options={[
								{ value: 'mesh_generation', label: 'Generate meshes' },
								{ value: 'unite_meshes', label: 'Unite meshes' },
							]}
							value={meshWorkflow}
							onChange={setMeshWorkflow}
						/>
					</FormRow>
					<SubmitRow label="Submit mesh job" isSubmitting={isSubmitting} disabled={false} onClick={handleSubmit} />
				</>
			)}
		</FormPanel>
	);
};

export default MeshJobForm;
