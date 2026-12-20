import React from 'react';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { FaChevronDown, FaDownload, FaSpinner } from 'react-icons/fa';

/** What a BioMATCHA result file is, by the end of its name. */
const OUTPUT_KINDS: { suffix: string; label: string }[] = [
	{ suffix: '_lovamap.json', label: 'Segmentation results' },
	{ suffix: '_labels.tif', label: 'Labeled image' },
	{ suffix: '_qc.csv', label: 'Quality control metrics' },
	{ suffix: '_settings_summary.json', label: 'Job settings' },
];

/** A name for the user, or null for a file we do not know. */
export const describeOutput = (name: string): string | null =>
	OUTPUT_KINDS.find((kind) => name.toLowerCase().endsWith(kind.suffix))?.label ?? null;

export interface DownloadChoice {
	key: string;
	label: string;
	/** Smaller, under the label: a file name or what the file holds */
	detail?: string;
	size?: string;
	onDownload: () => void;
}

interface Props {
	/** The main result, which Download gives on its own when there is nothing else */
	main: DownloadChoice;
	/** Other result files. With any, Download opens a menu with the main result first. */
	others: DownloadChoice[];
	/** All files at once, last in the menu */
	all?: DownloadChoice;
	isLoading: boolean;
}

const MENU_ANCHOR = { to: 'bottom start', gap: 4 } as const;

const Choice: React.FC<{ choice: DownloadChoice; isMain?: boolean }> = ({ choice, isMain }) => (
	<MenuItem>
		<button
			type="button"
			onClick={choice.onDownload}
			className={`flex w-full items-start gap-2 px-3 py-2 text-left text-sm data-[focus]:bg-gray-100 ${isMain ? 'border-l-4 border-link-100 bg-gray-50' : 'border-l-4 border-transparent'}`}
		>
			<FaDownload className={`mt-1 h-3 w-3 shrink-0 ${isMain ? 'text-link-100' : 'text-gray-400'}`} />
			<span className="min-w-0 flex-1">
				<span className={`block ${isMain ? 'font-semibold text-link-100' : 'text-gray-800'}`}>{choice.label}</span>
				{(choice.detail || choice.size) && (
					<span className="flex gap-2 text-xs text-gray-500">
						{choice.detail && <span className="min-w-0 truncate" title={choice.detail}>{choice.detail}</span>}
						{choice.size && <span className="shrink-0 text-gray-400">{choice.size}</span>}
					</span>
				)}
			</span>
		</button>
	</MenuItem>
);

/** The Results download of a job: one button, which opens a menu if the job has several files. */
const ResultsDownload: React.FC<Props> = ({ main, others, all, isLoading }) => {
	const icon = isLoading ? <FaSpinner className="animate-spin" /> : <FaDownload className="w-3 h-3" />;

	if (others.length === 0) {
		return (
			<button className="button-outline text-sm px-3 py-1 flex items-center gap-1" onClick={main.onDownload} disabled={isLoading}>
				{icon} Download
			</button>
		);
	}

	return (
		<Menu>
			<MenuButton className="button-outline text-sm px-3 py-1 flex items-center gap-1" disabled={isLoading}>
				{icon} Download <FaChevronDown className="w-2.5 h-2.5" />
			</MenuButton>
			<MenuItems
				anchor={MENU_ANCHOR}
				className="z-50 w-80 max-w-[90vw] overflow-hidden rounded-md bg-white py-1 shadow-lg ring-1 ring-black ring-opacity-5 focus:outline-none"
			>
				<Choice choice={main} isMain />
				{others.map((choice) => <Choice key={choice.key} choice={choice} />)}
				{all && <div className="mt-1 border-t border-gray-100 pt-1"><Choice choice={all} /></div>}
			</MenuItems>
		</Menu>
	);
};

export default ResultsDownload;
