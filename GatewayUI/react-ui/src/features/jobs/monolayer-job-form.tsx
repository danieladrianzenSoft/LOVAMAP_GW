import React, { useEffect, useRef, useState } from 'react';
import agent from '../../app/api/agent';
import { MonolayerJob, MonolayerMethod } from '../../app/models/job';
import { MONOLAYER_METHODS } from '../../app/helpers/monolayer';
import { TifMetadata, extractTifMetadata } from '../../app/helpers/tifMetadata';
import { Busy, DropArea, FileLine, FormPanel, FormRow, Note, SubmitRow, inputClass, radioClass } from './job-form-parts';

interface Props {
	onSubmit: (job: MonolayerJob) => Promise<void>;
	circlesAvailable?: boolean;
}

const ACCEPTED_FILES = { 'image/tiff': ['.tif', '.tiff'] };

/** Anything coarser is a print resolution (72 dpi = 353 µm), not a calibration. The monolayer tool has the same limit. */
const MAX_PLAUSIBLE_PIXEL_SIZE_UM = 25;

const getPixelSize = ({ dx }: TifMetadata): string =>
	dx != null && dx > 0 && dx <= MAX_PLAUSIBLE_PIXEL_SIZE_UM ? `${Number(dx.toPrecision(6))}` : '';

/** Null if left empty. */
const parseSize = (text: string): { value: number | null; isInvalid: boolean } => {
	if (text.trim() === '') return { value: null, isInvalid: false };
	const value = Number(text);
	return value > 0 && Number.isFinite(value) ? { value, isInvalid: false } : { value: null, isInvalid: true };
};

const MonolayerJobForm: React.FC<Props> = ({ onSubmit, circlesAvailable = false }) => {
	const [chosenMethod, setChosenMethod] = useState<MonolayerMethod>('circles');
	const method = circlesAvailable ? chosenMethod : 'cellpose';
	const [file, setFile] = useState<File | null>(null);
	const [diameterUm, setDiameterUm] = useState('');
	const [pixelSizeUm, setPixelSizeUm] = useState('');
	const [metadata, setMetadata] = useState<TifMetadata | null>(null); // null while the file is read
	const [maxFileSizeMb, setMaxFileSizeMb] = useState(500);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const submittingRef = useRef(false); // also stops a second click before the button is disabled

	useEffect(() => {
		agent.Jobs.getConfig()
			.then((config) => { if (config?.maxFileSizeMb) setMaxFileSizeMb(config.maxFileSizeMb); })
			.catch(() => { /* keep the default */ });
	}, []);

	const isTooLarge = file != null && file.size > maxFileSizeMb * 1_000_000;
	const diameter = parseSize(diameterUm);
	const pixelSize = parseSize(pixelSizeUm);

	const handleFile = async (selected: File) => {
		setFile(selected);
		const read = await extractTifMetadata(selected); // never throws
		setPixelSizeUm(getPixelSize(read));
		setMetadata(read);
	};

	const handleClear = () => {
		setFile(null);
		setMetadata(null);
		setPixelSizeUm('');
	};

	const pixelSizeInFile = metadata ? getPixelSize(metadata) : '';
	const hasUnequalPixels = pixelSizeInFile !== '' && metadata?.dx != null && metadata.dy != null
		&& Math.abs(metadata.dx / metadata.dy - 1) > 0.01;

	const handleSubmit = async () => {
		if (!file || submittingRef.current) return;
		submittingRef.current = true;
		setIsSubmitting(true);
		try {
			await onSubmit({ tifFile: file, method, diameterUm: diameter.value, pixelSizeUm: pixelSize.value });
		} finally {
			submittingRef.current = false;
			setIsSubmitting(false);
		}
	};

	return (
		<FormPanel>
			{circlesAvailable && (
				<FormRow label="Method">
					<fieldset disabled={isSubmitting} className="grid gap-4 md:grid-cols-2">
						<legend className="sr-only">Method</legend>
						{(['circles', 'cellpose'] as const).map((m) => (
							<label key={m} className="flex cursor-pointer items-start gap-3">
								<input
									type="radio"
									name="monolayerMethod"
									value={m}
									checked={method === m}
									onChange={() => setChosenMethod(m)}
									className={radioClass}
								/>
								<span className="space-y-1">
									<span className="block font-medium text-gray-800">{MONOLAYER_METHODS[m].label}</span>
									<span className="block text-xs text-gray-500">{MONOLAYER_METHODS[m].description}</span>
								</span>
							</label>
						))}
					</fieldset>
				</FormRow>
			)}

			<FormRow label="Image">
				<Note tone="warning">
					Do not use a slice of a 3D stack. It cuts most particles off-center, so the diameters come out too small
					even if the result looks plausible.
				</Note>
				{!file ? (
					<>
						<p>
							<span className="font-medium">Requirements:</span> 2D image of a single layer of particles, one channel,
							{' '}.tif, up to {maxFileSizeMb} MB
						</p>
						<DropArea accept={ACCEPTED_FILES} onFile={handleFile}>Drop a .tif file here, or click to select one</DropArea>
					</>
				) : (
					<>
						<FileLine file={file} onClear={handleClear} disabled={isSubmitting || !metadata} />
						{!metadata && <Busy>Reading the file...</Busy>}
						{isTooLarge && <Note tone="error">This file is larger than the server limit of {maxFileSizeMb} MB.</Note>}
					</>
				)}
			</FormRow>

			{file && metadata && !isTooLarge && (
				<>
					<FormRow label="Pixel size">
						<label htmlFor="monolayerPixelSize" className="mb-1 block text-xs text-gray-500">Pixel size (µm)</label>
						<input
							id="monolayerPixelSize"
							type="number"
							step="any"
							min="0"
							value={pixelSizeUm}
							onChange={(e) => setPixelSizeUm(e.target.value)}
							className={inputClass(pixelSize.isInvalid, pixelSizeUm.trim() === '')}
						/>
						{pixelSize.isInvalid && <Note tone="error">The pixel size must be greater than 0.</Note>}
						{!pixelSize.isInvalid && pixelSizeInFile !== '' && <Note>Read from the file. Please check it.</Note>}
						{!pixelSize.isInvalid && pixelSizeInFile === '' && (
							<Note tone={pixelSize.value == null ? 'warning' : 'info'}>
								We found no pixel size in this file. Please enter it here, or the sizes may be in pixels instead of µm.
							</Note>
						)}
						{hasUnequalPixels && (
							<Note tone="warning">
								The pixels of this image are not square ({metadata.dx} × {metadata.dy} µm), so the diameters will not be exact.
							</Note>
						)}
					</FormRow>
					<FormRow label="Particles">
						<label htmlFor="monolayerDiameter" className="mb-1 block text-xs text-gray-500">
							Approximate particle diameter (µm)
						</label>
						<input
							id="monolayerDiameter"
							type="number"
							step="any"
							min="0"
							placeholder="e.g. 100"
							value={diameterUm}
							onChange={(e) => setDiameterUm(e.target.value)}
							className={inputClass(diameter.isInvalid)}
						/>
						{diameter.isInvalid
							? <Note tone="error">The diameter must be greater than 0.</Note>
							: <Note>{MONOLAYER_METHODS[method].diameterHelp}</Note>}
					</FormRow>
					<SubmitRow
						label="Submit monolayer job"
						isSubmitting={isSubmitting}
						disabled={diameter.isInvalid || pixelSize.isInvalid}
						onClick={handleSubmit}
					/>
				</>
			)}
		</FormPanel>
	);
};

export default MonolayerJobForm;
