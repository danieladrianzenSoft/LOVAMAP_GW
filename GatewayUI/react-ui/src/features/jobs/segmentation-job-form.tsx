import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { FaSpinner, FaCheckCircle, FaExclamationTriangle, FaTimes } from 'react-icons/fa';
import { extractTifMetadata, TifMetadata } from '../../app/helpers/tifMetadata';
import { BiomatchaJob, GpuUsage, ObjectName, SegmentationJob, SegmentationMethod } from '../../app/models/job';
import {
	BIOMATCHA_VOXEL_WARNING, OBJECT_NAMES, SEGMENTATION_METHODS, formatGpuUsage, formatResetDate, hasSquarePixels,
} from '../../app/helpers/segmentationMethods';
import agent from '../../app/api/agent';
import VersionBadge from './version-badge';

interface Props {
	/** Resolves to false if there is certainly no job, so the next attempt is a new submission. */
	onSubmit: (job: SegmentationJob | BiomatchaJob) => Promise<boolean>;
	biomatchaAvailable?: boolean;
	gongVersion?: string | null;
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

/** Fallback if the config endpoint is unreachable */
const DEFAULT_MAX_FILE_SIZE_MB = { gong: 500, biomatcha: 1024 };

const SegmentationJobForm: React.FC<Props> = ({
	onSubmit, biomatchaAvailable = false, gongVersion, gpuUsage,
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
	const [objectName, setObjectName] = useState<ObjectName>('microgel');
	const [resolution, setResolution] = useState<'normal' | 'high'>('normal');
	const [submitAttempted, setSubmitAttempted] = useState(false);

	const fileInputRef = useRef<HTMLInputElement>(null);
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

	const onDrop = useCallback((accepted: File[]) => {
		if (accepted.length > 0) handleFile(accepted[0]);
	}, [handleFile]);

	const { getRootProps, getInputProps, isDragActive } = useDropzone({
		onDrop,
		accept: { 'image/tiff': ['.tif', '.tiff'] },
		multiple: false,
	});

	const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
		const f = e.target.files?.[0];
		if (f) handleFile(f);
	};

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
			const key = JSON.stringify({ ...settings, tifFile: null, objectName });
			const last = lastSubmission.current;
			const id = last?.file === file && last.settings === key ? last.id : newId();
			lastSubmission.current = { file, settings: key, id };
			job = { method: 'biomatcha', submissionId: id, objectName, ...settings };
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
	const missingDimensions = !dx || !dz || (!isBiomatcha && !dy);
	const canSubmit = file && !fileSizeError && diameterUm && !missingDimensions && !isExtracting && !isSubmitting
		&& !hasChannelError && !hasPixelShapeError;

	// Helpers for the metadata summary
	const dxFromMeta = metadata?.dx != null;
	const dyFromMeta = metadata?.dy != null || (isBiomatcha && dxFromMeta); // square pixels: only dx is needed
	const dzFromMeta = metadata?.dz != null;
	const allDimsFromMeta = dxFromMeta && dyFromMeta && dzFromMeta;
	const noDimsFromMeta = metadata?.dx == null && metadata?.dy == null && metadata?.dz == null;
	const missingFromMeta = [
		...(!dxFromMeta ? ['dx'] : []),
		...(!dyFromMeta && !isBiomatcha ? ['dy'] : []),
		...(!dzFromMeta ? ['dz'] : []),
	];

	return (
		<div className="space-y-6">
			{/* ── Method ── */}
			{biomatchaAvailable && (
				<fieldset disabled={isSubmitting}>
					<legend className="text-sm font-medium text-gray-700 mb-2">Segmentation method</legend>
					<div className="grid gap-3 md:grid-cols-2">
						{(['gong', 'biomatcha'] as const).map((m) => (
							<label key={m} className={`flex items-start gap-3 p-4 border rounded-lg cursor-pointer transition-colors text-sm ${
								method === m ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-gray-400'
							}`}>
								<input
									type="radio"
									name="segmentationMethod"
									value={m}
									checked={method === m}
									onChange={() => setMethod(m)}
									className="mt-0.5 text-blue-600"
								/>
								<span className="space-y-1">
									<span className="block">
										<span className="font-medium text-gray-800">{SEGMENTATION_METHODS[m].label}</span>
										<span className="text-gray-400"> · {SEGMENTATION_METHODS[m].tool}</span>
										{m === 'gong' && <VersionBadge version={gongVersion} />}
									</span>
									<span className="block text-gray-500">
										{m === 'gong'
											? 'Best for binarized images.'
											: 'AI model for microgels, cells or nuclei. Runs on a cloud GPU.'}
										{' '}Up to {formatLimit(maxFileSizesMb[m])}.
									</span>
									{m === 'biomatcha' && gpuUsage && (
										<span className={`block text-xs ${gpuUsage.remainingSeconds > 0 ? 'text-gray-500' : 'text-amber-700'}`}>
											{formatGpuUsage(gpuUsage)}, resets on {formatResetDate(gpuUsage.resetsAt)}
										</span>
									)}
								</span>
							</label>
						))}
					</div>
					{isBiomatcha && (
						<p className="text-xs text-gray-500 mt-2">
							A run can take at most 1 hour and is stopped after that. The time used counts towards your monthly GPU time, also if the run fails.
						</p>
					)}
				</fieldset>
			)}

			{/* ── Step 1: File Upload ── */}
			{!file ? (
				<div className="space-y-4">
					{/* Requirements info box */}
					<div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
						<div className="text-sm text-gray-600 space-y-2">
							<p className="font-medium text-gray-700">Image requirements</p>
							<ul className="list-disc list-inside space-y-1 text-gray-500">
								<li><strong>Format:</strong> .tif or .tiff (3D image stack with multiple z-slices)</li>
								<li><strong>Channels:</strong> single-channel only</li>
								{isBiomatcha
									? <li><strong>Pixels:</strong> square (dx equals dy)</li>
									: <li><strong>Binarization:</strong> image should be binarized (black & white) — if not, the server will attempt to verify</li>}
								<li><strong>Max file size:</strong> {formatLimit(maxFileSizeMb)}</li>
							</ul>
							<p className="text-gray-400 text-xs pt-1">
								Voxel dimensions ({isBiomatcha ? 'dx, dz' : 'dx, dy, dz'}) will be read from the file metadata when available. If any values are missing, you will be prompted to enter them manually.
							</p>
						</div>
					</div>

					{/* Dropzone */}
					<div
						{...getRootProps()}
						className={`border-2 border-dashed rounded-lg p-10 text-center cursor-pointer transition-colors ${
							isDragActive ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-gray-400'
						}`}
					>
						<input {...getInputProps()} />
						<p className="text-gray-500">
							Drag & drop a <strong>.tif</strong> file here, or click to select
						</p>
					</div>
					<input
						ref={fileInputRef}
						type="file"
						accept=".tif,.tiff"
						onChange={handleFileInput}
						className="hidden"
					/>
				</div>
			) : (
				<div className="space-y-6">
					{/* ── File header ── */}
					<div className="flex items-center justify-between">
						<div className="flex items-center gap-2">
							<span className="font-medium text-gray-700">{file.name}</span>
							<span className={`text-xs ${fileSizeError ? 'text-red-500 font-medium' : 'text-gray-400'}`}>
								({(file.size / (1024 * 1024)).toFixed(1)} MB)
							</span>
						</div>
						<button
							type="button"
							className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700"
							onClick={handleClear}
							disabled={isSubmitting}
						>
							<FaTimes className="w-3 h-3" /> Change file
						</button>
					</div>

					{/* ── File too large error ── */}
					{fileSizeError && (
						<div className="rounded-lg border border-red-200 bg-red-50 p-4 flex gap-2.5 items-start">
							<FaExclamationTriangle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
							<div className="text-sm text-red-700 space-y-1">
								<p className="font-medium">File too large</p>
								<p>
									This file is {(file.size / (1024 * 1024)).toFixed(0)} MB, which exceeds
									the server limit of {formatLimit(maxFileSizeMb)}. You can try compressing the TIF
									(e.g. LZW compression in ImageJ/Fiji), cropping the volume, or
									downsampling to reduce the file size.
								</p>
							</div>
						</div>
					)}

					{/* ── Extracting spinner ── */}
					{isExtracting && (
						<div className="flex items-center gap-2 text-sm text-gray-500 py-4">
							<FaSpinner className="animate-spin" /> Reading file metadata...
						</div>
					)}

					{/* ── Step 2: Metadata summary ── */}
					{metadata && !isExtracting && !fileSizeError && (
						<div className="space-y-6">
							{/* File checks */}
							<div className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-3">
								<div className="text-sm font-medium text-gray-700">File Checks</div>
								<div className="flex flex-wrap gap-2">
									<span className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${
										metadata.channels === 1
											? 'bg-green-100 text-green-700'
											: 'bg-red-100 text-red-700'
									}`}>
										{metadata.channels === 1
											? <><FaCheckCircle /> Single-channel</>
											: <><FaExclamationTriangle /> {metadata.channels} channels — must be 1</>
										}
									</span>
									{!isBiomatcha && <span className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${
										metadata.isBinary
											? 'bg-green-100 text-green-700'
											: 'bg-yellow-100 text-yellow-700'
									}`}>
										{metadata.isBinary
											? <><FaCheckCircle /> Binarized</>
											: <><FaExclamationTriangle /> Binarization unconfirmed — will be verified on submission</>
										}
									</span>}
								</div>

								{metadata.channels !== 1 && (
									<div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded p-2.5">
										This file has {metadata.channels} channels. Particle segmentation requires a single-channel {isBiomatcha ? '' : 'binarized '}image. Please preprocess your image and try again.
									</div>
								)}
							</div>

							{hasPixelShapeError && (
								<div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded p-2.5">
									The pixels of this image are not square (dx = {metadata.dx} µm, dy = {metadata.dy} µm).
									{' '}{SEGMENTATION_METHODS.biomatcha.label} needs square pixels. Please resample the image, or use {SEGMENTATION_METHODS.gong.label}.
								</div>
							)}

							{mayTakeTooLong && (
								<div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 flex gap-2 items-start">
									<FaExclamationTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
									<span>
										This image is large ({Math.round(metadata.voxels! / 1_000_000)} million voxels), so the run may not finish
										within the 1-hour limit. Consider cropping or downsampling it first.
									</span>
								</div>
							)}

							{/* Voxel dimensions summary */}
							<div className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-3">
								<div className="text-sm font-medium text-gray-700">Voxel Dimensions</div>

								{allDimsFromMeta && (
									<div className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg p-3 flex gap-2 items-start">
										<FaCheckCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
										<span>All voxel dimensions were successfully extracted from the file metadata. Please confirm the values below are correct.</span>
									</div>
								)}

								{!allDimsFromMeta && !noDimsFromMeta && (
									<div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 flex gap-2 items-start">
										<FaExclamationTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
										<span>
											<strong>{missingFromMeta.join(', ')}</strong> could not be extracted from the file metadata.
											{' '}Please enter {missingFromMeta.length === 1 ? 'this value' : 'these values'} manually.
										</span>
									</div>
								)}

								{noDimsFromMeta && (
									<div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 flex gap-2 items-start">
										<FaExclamationTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
										<span>
											No voxel dimensions could be extracted from the file metadata. Please enter {isBiomatcha ? 'dx and dz' : 'dx, dy, and dz'} manually.
										</span>
									</div>
								)}

								{/* Per-dimension status + input */}
								{submitAttempted && missingDimensions && (
									<div className="text-sm text-red-600">
										All voxel dimensions are required to run segmentation.
									</div>
								)}
								<div className={`grid gap-4 ${isBiomatcha ? 'grid-cols-2' : 'grid-cols-3'}`}>
									{([
										{ key: 'dx', label: isBiomatcha ? 'dx (pixel size)' : 'dx (pixel width)', value: dx, setter: setDx, fromMeta: dxFromMeta, placeholder: 'e.g. 0.5' },
										{ key: 'dy', label: 'dy (pixel height)', value: dy, setter: setDy, fromMeta: dyFromMeta, placeholder: 'e.g. 0.5' },
										{ key: 'dz', label: 'dz (z-spacing)', value: dz, setter: setDz, fromMeta: dzFromMeta, placeholder: 'e.g. 1.0' },
									] as const).filter(({ key }) => key !== 'dy' || !isBiomatcha).map(({ key, label, value, setter, fromMeta, placeholder }) => (
										<div key={key}>
											<label htmlFor={`voxel-${key}`} className="block text-xs text-gray-500 mb-1">
												{label} <span className="text-red-500">*</span>
											</label>
											<input
												id={`voxel-${key}`}
												type="number"
												step="any"
												value={value}
												onChange={(e) => setter(e.target.value)}
												className={`w-full border rounded-md px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
													submitAttempted && !value
														? 'border-red-400 bg-red-50/30'
														: !value
															? 'border-amber-300 bg-amber-50/30'
															: 'border-gray-300'
												}`}
												placeholder={placeholder}
											/>
											<span className={`block text-[11px] mt-1 ${fromMeta ? 'text-green-600' : 'text-amber-600'}`}>
												{fromMeta ? 'From metadata' : 'Manual entry required'}
											</span>
										</div>
									))}
								</div>
							</div>

							{/* ── Step 3: Segmentation parameters ── */}
							<div className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-4">
								<div className="text-sm font-medium text-gray-700">Segmentation Parameters</div>

								{/* Object type */}
								{isBiomatcha && (
									<div>
										<div className="block text-xs text-gray-500 mb-2">Object type</div>
										<div className="flex gap-3">
											{(Object.keys(OBJECT_NAMES) as ObjectName[]).map((name) => (
												<label key={name} className={`flex items-center gap-2 px-4 py-2 border rounded-lg cursor-pointer transition-colors text-sm ${
													objectName === name ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-gray-400'
												}`}>
													<input
														type="radio"
														name="objectName"
														value={name}
														checked={objectName === name}
														onChange={() => setObjectName(name)}
														className="text-blue-600"
													/>
													{OBJECT_NAMES[name]}
												</label>
											))}
										</div>
									</div>
								)}

								{/* Fluorescent label */}
								<div>
									<label className="block text-xs text-gray-500 mb-2">
										Fluorescent label — are particles the bright {isBiomatcha ? 'regions in the' : '(white) regions in the binarized'} image?
									</label>
									<div className="flex gap-3">
										<label className={`flex items-center gap-2 px-4 py-2 border rounded-lg cursor-pointer transition-colors text-sm ${
											fluorescentLabel === 1 ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-gray-400'
										}`}>
											<input
												type="radio"
												name="fluorescentLabel"
												value={1}
												checked={fluorescentLabel === 1}
												onChange={() => setFluorescentLabel(1)}
												className="text-blue-600"
											/>
											{isBiomatcha ? 'Yes, particles are bright (1)' : 'Yes, particles are white (1)'}
										</label>
										<label className={`flex items-center gap-2 px-4 py-2 border rounded-lg cursor-pointer transition-colors text-sm ${
											fluorescentLabel === 0 ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-gray-400'
										}`}>
											<input
												type="radio"
												name="fluorescentLabel"
												value={0}
												checked={fluorescentLabel === 0}
												onChange={() => setFluorescentLabel(0)}
												className="text-blue-600"
											/>
											{isBiomatcha ? 'No, particles are dark (0)' : 'No, void space is white (0)'}
										</label>
									</div>
								</div>

								{/* Diameter */}
								<div>
									<label htmlFor="diameterUm" className="block text-xs text-gray-500 mb-1">
										Approximate particle diameter (µm) <span className="text-red-500">*</span>
									</label>
									<p className="text-[11px] text-gray-400 mb-1.5">
										An estimate is fine{isBiomatcha ? '.' : " — this guides the watershed algorithm's seed detection, not the final segmentation boundaries."}
									</p>
									<input
										id="diameterUm"
										type="number"
										step="any"
										min="0"
										value={diameterUm}
										onChange={(e) => setDiameterUm(e.target.value)}
										className={`w-48 border rounded-md px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
											submitAttempted && !diameterUm ? 'border-red-400 bg-red-50/30' : 'border-gray-300'
										}`}
										placeholder="e.g. 100"
									/>
									{diameter != null && (
										<span className="ml-3 text-sm text-gray-500">radius {Number((diameter / 2).toPrecision(6))} µm</span>
									)}
								</div>

								{/* Resolution */}
								<div>
									<label className="block text-xs text-gray-500 mb-2">
										Resolution
									</label>
									<div className="flex gap-3">
										<label className={`flex items-center gap-2 px-4 py-2 border rounded-lg cursor-pointer transition-colors text-sm ${
											resolution === 'normal' ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-gray-400'
										}`}>
											<input
												type="radio"
												name="resolution"
												value="normal"
												checked={resolution === 'normal'}
												onChange={() => setResolution('normal')}
												className="text-blue-600"
											/>
											Normal
										</label>
										<label className={`flex items-center gap-2 px-4 py-2 border rounded-lg cursor-pointer transition-colors text-sm ${
											resolution === 'high' ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-gray-400'
										}`}>
											<input
												type="radio"
												name="resolution"
												value="high"
												checked={resolution === 'high'}
												onChange={() => setResolution('high')}
												className="text-blue-600"
											/>
											High
										</label>
									</div>
									<p className="text-[11px] text-gray-400 mt-1.5">
										{isBiomatcha
											? 'Detail of the result file for LOVAMAP and the mesh: Normal targets ~50M voxels, High ~200M. Does not change the segmentation itself.'
											: 'Normal targets ~50M voxels, High targets ~200M voxels. Higher resolution increases accuracy but takes longer to process.'}
									</p>
								</div>
							</div>

							{/* ── Submit ── */}
							<div>
								<button
									type="button"
									onClick={handleSubmit}
									disabled={isSubmitting || (!canSubmit && submitAttempted)}
									className="button-outline disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
								>
									{isSubmitting && <FaSpinner className="animate-spin" />}
									{isSubmitting ? 'Submitting...' : 'Submit Segmentation Job'}
								</button>
							</div>
						</div>
					)}
				</div>
			)}
		</div>
	);
};

export default SegmentationJobForm;
