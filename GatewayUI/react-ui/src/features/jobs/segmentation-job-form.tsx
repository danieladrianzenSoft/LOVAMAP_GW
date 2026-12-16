import React, { useCallback, useEffect, useRef, useState } from 'react';
import { extractTifMetadata, TifMetadata } from '../../app/helpers/tifMetadata';
import { BiomatchaJob, GpuUsage, SegmentationJob, SegmentationMethod } from '../../app/models/job';
import {
	BIOMATCHA_VOXEL_WARNING, SEGMENTATION_METHODS, formatLimits, formatTimeLeft, hasSquarePixels,
} from '../../app/helpers/segmentationMethods';
import agent from '../../app/api/agent';
import VersionBadge from './version-badge';
import {
	Busy, Choice, DropArea, FileLine, FormPanel, FormRow, Note, SubmitRow, inputClass, radioClass,
} from './job-form-parts';

interface Props {
	/** Resolves to false if there is certainly no job, so the next attempt is a new submission. */
	onSubmit: (job: SegmentationJob | BiomatchaJob) => Promise<boolean>;
	biomatchaAvailable?: boolean;
	gongVersion?: string | null;
	biomatchaVersion?: string | null;
	/** Undefined while loading, null if it could not be loaded. */
	gpuUsage?: GpuUsage | null;
}

/** Like crypto.randomUUID, which browsers only offer on https and localhost. */
const newId = (): string => {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
	return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
};

const parsePositive = (value: string): number | null => {
	const number = parseFloat(value);
	return number > 0 ? number : null;
};

/** The largest limit is 1 GiB, which is 1073 MB */
const formatLimit = (mb: number): string => mb >= 1000 ? `${Math.floor(mb / 1000)} GB` : `${mb} MB`;

const ACCEPTED_FILES = { 'image/tiff': ['.tif', '.tiff'] };

/** Fallback if the config endpoint is unreachable */
const DEFAULT_MAX_FILE_SIZE_MB = { gong: 500, biomatcha: 1024 };

const SegmentationJobForm: React.FC<Props> = ({
	onSubmit, biomatchaAvailable = false, gongVersion, biomatchaVersion, gpuUsage,
}) => {
	const [method, setMethod] = useState<SegmentationMethod>('gong');
	const isBiomatcha = method === 'biomatcha';
	const [file, setFile] = useState<File | null>(null);
	const [metadata, setMetadata] = useState<TifMetadata | null>(null);
	const [isExtracting, setIsExtracting] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [maxFileSizesMb, setMaxFileSizesMb] = useState(DEFAULT_MAX_FILE_SIZE_MB);

	// Form fields
	const [dx, setDx] = useState<string>('');
	const [dy, setDy] = useState<string>('');
	const [dz, setDz] = useState<string>('');
	const [fluorescentLabel, setFluorescentLabel] = useState<number>(1);
	const [diameterUm, setDiameterUm] = useState<string>('');
	const [resolution, setResolution] = useState<'normal' | 'high'>('normal');
	const [submitAttempted, setSubmitAttempted] = useState(false);

	const submittingRef = useRef(false); // also stops a second click before the button is disabled
	const lastSubmission = useRef<{ file: File; settings: string; id: string } | null>(null);

	// Fetch server config on mount
	useEffect(() => {
		agent.Jobs.getConfig()
			.then((cfg) => {
				setMaxFileSizesMb((sizes) => ({
					gong: cfg?.maxFileSizeMb || sizes.gong,
					biomatcha: cfg?.biomatchaMaxFileSizeMb || sizes.biomatcha,
				}));
			})
			.catch(() => {
				// keep default
			});
	}, []);

	const maxFileSizeMb = maxFileSizesMb[method];
	const fileSizeError = file != null && file.size > maxFileSizeMb * 1_000_000;

	const handleFile = useCallback(async (selectedFile: File) => {
		setSubmitAttempted(false);
		setFile(selectedFile);
		setIsExtracting(true);
		try {
			const meta = await extractTifMetadata(selectedFile);
			console.log('[SegmentationJobForm] extracted metadata:', meta);
			setMetadata(meta);
			if (meta.dx != null) setDx(meta.dx.toFixed(4));
			if (meta.dy != null) setDy(meta.dy.toFixed(4));
			if (meta.dz != null) setDz(meta.dz.toFixed(4));
		} catch (err) {
			console.error('Metadata extraction failed:', err);
		} finally {
			setIsExtracting(false);
		}
	}, []);

	const handleClear = () => {
		setFile(null);
		setMetadata(null);
		setDx('');
		setDy('');
		setDz('');
		setDiameterUm('');
		setSubmitAttempted(false);
	};

	const handleSubmit = async () => {
		setSubmitAttempted(true);
		const size = { dx: parsePositive(dx), dy: parsePositive(dy), dz: parsePositive(dz) };
		const diameter = parsePositive(diameterUm);
		if (!canSubmit || submittingRef.current || !file || !size.dx || !size.dz || !diameter) return;

		const settings = { tifFile: file, fluorescentLabel, diameterUm: diameter, resolution, dx: size.dx, dz: size.dz };
		let job: SegmentationJob | BiomatchaJob;
		if (isBiomatcha) {
			// The same submission keeps its ID when it is repeated. Any change makes it a new one.
			const key = JSON.stringify({ ...settings, tifFile: null });
			const last = lastSubmission.current;
			const id = last?.file === file && last.settings === key ? last.id : newId();
			lastSubmission.current = { file, settings: key, id };
			job = { method: 'biomatcha', submissionId: id, ...settings };
		} else {
			if (!size.dy) return;
			job = { method: 'gong', ...settings, dy: size.dy };
		}

		submittingRef.current = true;
		setIsSubmitting(true);
		try {
			if (!await onSubmit(job)) lastSubmission.current = null;
		} finally {
			submittingRef.current = false;
			setIsSubmitting(false);
		}
	};

	const hasChannelError = metadata != null && metadata.channels !== 1;
	const hasPixelShapeError = isBiomatcha && metadata != null && !hasSquarePixels(metadata.dx, metadata.dy);
	const mayTakeTooLong = isBiomatcha && metadata?.voxels != null && metadata.voxels > BIOMATCHA_VOXEL_WARNING;
	const diameter = parsePositive(diameterUm);
	const missingDimensions = parsePositive(dx) == null || parsePositive(dz) == null || (!isBiomatcha && parsePositive(dy) == null);
	const canSubmit = file && !fileSizeError && diameter != null && !missingDimensions && !isExtracting && !isSubmitting
		&& !hasChannelError && !hasPixelShapeError;

	const dimensions = [
		{ key: 'dx', label: isBiomatcha ? 'dx (pixel size)' : 'dx (pixel width)', value: dx, setter: setDx, fromFile: metadata?.dx != null },
		// Cellpose AI needs square pixels, so dx is enough
		...(isBiomatcha ? [] : [{ key: 'dy', label: 'dy (pixel height)', value: dy, setter: setDy, fromFile: metadata?.dy != null }]),
		{ key: 'dz', label: 'dz (between slices)', value: dz, setter: setDz, fromFile: metadata?.dz != null },
	];
	const notInFile = dimensions.filter((d) => !d.fromFile).map((d) => d.key);

	return (
		<FormPanel>
			{biomatchaAvailable && (
				<FormRow label="Method">
					<fieldset disabled={isSubmitting} className="grid gap-4 md:grid-cols-2">
						<legend className="sr-only">Segmentation method</legend>
						{(['gong', 'biomatcha'] as const).map((m) => (
							<label key={m} className="flex cursor-pointer items-start gap-3">
								<input
									type="radio"
									name="segmentationMethod"
									value={m}
									checked={method === m}
									onChange={() => setMethod(m)}
									className={radioClass}
								/>
								<span className="space-y-1">
									<span className="block">
										<span className="font-medium text-gray-800">{SEGMENTATION_METHODS[m].label}</span>
										<VersionBadge version={m === 'gong' ? gongVersion : biomatchaVersion} />
									</span>
									<span className="block text-xs text-gray-500">
										{SEGMENTATION_METHODS[m].description} Up to {formatLimit(maxFileSizesMb[m])}.
									</span>
									{m === 'biomatcha' && gpuUsage && (
										<span className={`block text-xs ${gpuUsage.remainingSeconds > 0 ? 'text-gray-500' : 'text-amber-700'}`}>
											{formatTimeLeft(gpuUsage)}
										</span>
									)}
									{m === 'biomatcha' && gpuUsage === null && (
										<span className="block text-xs text-gray-500">Your remaining time could not be loaded</span>
									)}
								</span>
							</label>
						))}
					</fieldset>
					{isBiomatcha && <Note>{formatLimits(gpuUsage)} Failed runs also count towards your monthly limit.</Note>}
				</FormRow>
			)}

			<FormRow label="Image">
				{!file ? (
					<>
						<p>
							<span className="font-medium">Requirements:</span>
							{' '}{isBiomatcha ? 'single-channel 3D stack with square pixels' : 'binarized, single-channel 3D stack'},
							{' '}.tif, up to {formatLimit(maxFileSizeMb)}
						</p>
						<DropArea accept={ACCEPTED_FILES} onFile={handleFile}>Drop a .tif file here, or click to select one</DropArea>
					</>
				) : (
					<>
						<FileLine
							file={file}
							details={[metadata?.channels === 1 && 'single-channel', metadata?.isBinary && 'binarized']}
							onClear={handleClear}
							disabled={isSubmitting}
						/>
						{isExtracting && <Busy>Reading the file...</Busy>}
						{!isExtracting && !metadata && <Note tone="error">This file could not be read. Please choose another one.</Note>}
						{fileSizeError && (
							<Note tone="error">
								This file is larger than the server limit of {formatLimit(maxFileSizeMb)}. Try compressing the TIF
								(for example with LZW in ImageJ/Fiji), cropping it, or downsampling it.
							</Note>
						)}
						{hasChannelError && (
							<Note tone="error">This file has {metadata.channels} channels, but must have exactly one. Please extract the particle channel first.</Note>
						)}
						{!isBiomatcha && metadata?.isBinary === false && !hasChannelError && !fileSizeError && (
							<Note tone="warning">We could not tell whether this image is binarized. It will be checked after you submit.</Note>
						)}
						{mayTakeTooLong && !fileSizeError && (
							<Note tone="warning">
								This image is large ({Math.round(metadata.voxels! / 1_000_000)} million voxels), so the run may not finish
								within the 1-hour limit. Consider cropping or downsampling it first.
							</Note>
						)}
					</>
				)}
			</FormRow>

			{metadata && !isExtracting && !fileSizeError && (
				<>
					<FormRow label="Voxel size (µm)">
						<div className="flex flex-wrap gap-4">
							{dimensions.map(({ key, label, value, setter, fromFile }) => (
								<div key={key}>
									<label htmlFor={`voxel-${key}`} className="mb-1 block text-xs text-gray-500">{label}</label>
									<input
										id={`voxel-${key}`}
										type="number"
										step="any"
										min="0"
										value={value}
										onChange={(e) => setter(e.target.value)}
										className={inputClass(submitAttempted && parsePositive(value) == null, !fromFile && parsePositive(value) == null)}
									/>
								</div>
							))}
						</div>
						{notInFile.length === 0
							? <Note>Read from the file. Please check {dimensions.length === 2 ? 'both' : 'all'} values.</Note>
							: (
								<Note tone={!missingDimensions ? 'info' : submitAttempted ? 'error' : 'warning'}>
									The file does not contain {notInFile.join(', ').replace(/, (?=[^,]*$)/, ' and ')}. Please enter {notInFile.length === 1 ? 'it' : 'them'} here.
								</Note>
							)}
						{notInFile.length === 0 && missingDimensions && submitAttempted && <Note tone="error">Every value must be greater than 0.</Note>}
						{hasPixelShapeError && (
							<Note tone="error">
								The pixels of this image are not square (dx = {metadata.dx} µm, dy = {metadata.dy} µm).
								{' '}{SEGMENTATION_METHODS.biomatcha.label} needs square pixels. Please resample the image, or use {SEGMENTATION_METHODS.gong.label}.
							</Note>
						)}
						{isBiomatcha && metadata.dx == null && (
							<Note>
								{SEGMENTATION_METHODS.biomatcha.label} requires square pixels, so dy is the same as dx.
								{' '}If your pixels are not square, use {SEGMENTATION_METHODS.gong.label}, which accepts different values for dx and dy.
							</Note>
						)}
					</FormRow>

					<FormRow label="Particles">
						<div className="flex flex-wrap gap-x-8 gap-y-4">
							<div>
								<label htmlFor="diameterUm" className="mb-1 block text-xs text-gray-500">Approximate particle diameter (µm)</label>
								<input
									id="diameterUm"
									type="number"
									step="any"
									min="0"
									value={diameterUm}
									onChange={(e) => setDiameterUm(e.target.value)}
									className={inputClass(submitAttempted && diameter == null)}
									placeholder="e.g. 100"
								/>
								{diameter != null && (
									<span className="ml-3 text-xs text-gray-500">radius {Number((diameter / 2).toPrecision(6))} µm</span>
								)}
								<div className="mt-2">
									{submitAttempted && diameter == null
										? <Note tone="error">Please enter the diameter. An estimate is fine.</Note>
										: <Note>An estimate is fine.</Note>}
								</div>
							</div>
							<div>
								<div className="mb-1 text-xs text-gray-500">Particles in the image are</div>
								<Choice
									name="fluorescentLabel"
									label="Particles in the image are"
									options={[{ value: 1, label: 'Bright' }, { value: 0, label: 'Dark' }]}
									value={fluorescentLabel}
									onChange={setFluorescentLabel}
								/>
							</div>
						</div>
					</FormRow>

					<FormRow label="Resolution">
						<Choice
							name="resolution"
							label="Resolution"
							options={[{ value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }]}
							value={resolution}
							onChange={setResolution}
						/>
						<Note>
							About {resolution === 'high' ? 200 : 50} million voxels.{' '}
							{isBiomatcha
								? 'Only affects the result file for LOVAMAP and the mesh, not the segmentation itself.'
								: 'High is more accurate, but takes longer.'}
						</Note>
					</FormRow>

					<SubmitRow
						label="Submit segmentation job"
						isSubmitting={isSubmitting}
						disabled={!canSubmit && submitAttempted}
						onClick={handleSubmit}
					/>
				</>
			)}
		</FormPanel>
	);
};

export default SegmentationJobForm;
