import React from 'react';
import { Accept, useDropzone } from 'react-dropzone';
import { FaExclamationTriangle, FaSpinner } from 'react-icons/fa';

/* Building blocks of the job forms, so that they all look the same. */

/** One surface with a row per topic. */
export const FormPanel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
	<div className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">{children}</div>
);

/** One line of a form: label on the left, or above on small screens. */
export const FormRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
	<div className="px-6 py-5 md:grid md:grid-cols-[8rem_1fr] md:gap-6">
		<div className="mb-2 text-sm font-medium text-gray-700 md:mb-0">{label}</div>
		<div className="min-w-0 space-y-2 text-sm text-gray-700">{children}</div>
	</div>
);

/** Gray for information. Color only if the user should do something. */
export const Note: React.FC<{ tone?: 'info' | 'warning' | 'error'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
	<p className={`flex items-start gap-1.5 text-xs ${{ info: 'text-gray-500', warning: 'text-amber-700', error: 'text-red-600' }[tone]}`}>
		{tone !== 'info' && <FaExclamationTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />}
		<span>{children}</span>
	</p>
);

export const radioClass = 'mt-0.5 h-4 w-4 accent-link-200';

export const inputClass = (isInvalid = false, isNeeded = false): string =>
	`w-32 rounded-md border bg-white px-3 py-2 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-link-100 ${
		isInvalid ? 'border-red-400' : isNeeded ? 'border-amber-400' : 'border-gray-300'
	}`;

interface ChoiceProps<T extends string | number> {
	name: string;
	label: string;
	options: { value: T; label: string }[];
	value: T;
	onChange: (value: T) => void;
}

/** Radio buttons that look like one control. */
export const Choice = <T extends string | number>({ name, label, options, value, onChange }: ChoiceProps<T>) => (
	<div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-gray-300 p-0.5">
		{options.map((option) => (
			<label
				key={option.value}
				className={`cursor-pointer rounded px-4 py-1.5 transition-colors focus-within:ring-2 focus-within:ring-link-100 ${
					value === option.value ? 'bg-link-200 text-white' : 'text-gray-600 hover:text-gray-900'
				}`}
			>
				<input
					type="radio"
					name={name}
					checked={value === option.value}
					onChange={() => onChange(option.value)}
					className="sr-only"
				/>
				{option.label}
			</label>
		))}
	</div>
);

interface ToggleProps {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	children?: React.ReactNode;
}

/** An on/off switch. The children explain it. */
export const Toggle: React.FC<ToggleProps> = ({ label, checked, onChange, children }) => (
	<div className="space-y-1">
		<label className="inline-flex cursor-pointer items-center gap-3">
			<span className="relative h-6 w-11 shrink-0">
				<input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
				<span className="absolute inset-0 rounded-full bg-gray-200 transition-colors peer-checked:bg-link-200 peer-focus-visible:ring-2 peer-focus-visible:ring-link-100" />
				<span className="absolute left-1 top-1 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-5" />
			</span>
			{label}
		</label>
		{children}
	</div>
);

interface DropAreaProps {
	accept: Accept;
	onFile: (file: File) => void;
	children: React.ReactNode;
}

export const DropArea: React.FC<DropAreaProps> = ({ accept, onFile, children }) => {
	const { getRootProps, getInputProps, isDragActive } = useDropzone({
		onDrop: (accepted) => { if (accepted.length > 0) onFile(accepted[0]); },
		accept,
		multiple: false,
	});
	return (
		<div
			{...getRootProps()}
			className={`cursor-pointer rounded-md border border-dashed px-6 py-10 text-center text-gray-500 transition-colors ${
				isDragActive ? 'border-link-200 bg-gray-50' : 'border-gray-300 hover:border-gray-400'
			}`}
		>
			<input {...getInputProps()} />
			{children}
		</div>
	);
};

interface FileLineProps {
	file: File;
	/** Shown after the size. Empty ones are skipped. */
	details?: (string | false | null | undefined)[];
	onClear: () => void;
	disabled?: boolean;
}

/** MB as before, but small files, such as a CSV, in KB instead of "0.0 MB". */
const formatFileSize = (bytes: number) =>
	bytes >= 100_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;

export const FileLine: React.FC<FileLineProps> = ({ file, details = [], onClear, disabled }) => (
	<div className="flex items-baseline justify-between gap-4">
		<div className="min-w-0 break-words">
			{file.name}
			<span className="text-gray-500">
				{[formatFileSize(file.size), ...details].filter(Boolean).map((detail) => ` · ${detail}`).join('')}
			</span>
		</div>
		<button
			type="button"
			className="shrink-0 text-gray-500 underline hover:text-gray-800 disabled:opacity-50"
			onClick={onClear}
			disabled={disabled}
		>
			Change
		</button>
	</div>
);

export const Busy: React.FC<{ children: React.ReactNode }> = ({ children }) => (
	<p className="flex items-center gap-2 text-xs text-gray-500"><FaSpinner className="animate-spin" /> {children}</p>
);

interface SubmitRowProps {
	label: string;
	isSubmitting: boolean;
	disabled: boolean;
	onClick: () => void;
}

export const SubmitRow: React.FC<SubmitRowProps> = ({ label, isSubmitting, disabled, onClick }) => (
	<div className="px-6 py-5 md:pl-[11rem]">
		<button type="button" onClick={onClick} disabled={isSubmitting || disabled} className="button-primary gap-2">
			{isSubmitting && <FaSpinner className="animate-spin" />}
			{isSubmitting ? 'Submitting...' : label}
		</button>
	</div>
);
