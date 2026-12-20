import React, { useEffect, useMemo, useState } from "react";
import agent from "../../app/api/agent";
import { RELEASE_NOTE_FILTERS, ReleaseNote } from "../../app/models/releaseNote";
import ReleaseNoteEntry from "./release-note-entry";

const Chip: React.FC<{ label: string; selected: boolean; onClick: () => void; small?: boolean }> = ({ label, selected, onClick, small }) => (
	<button type="button" onClick={onClick} aria-pressed={selected}
		className={`rounded-full border transition-colors ${small ? "px-2.5 py-0.5 text-xs" : "px-3 py-1 text-sm"} ${selected
			? "border-primary-600 bg-primary-600 text-white"
			: "border-gray-300 bg-white text-gray-700 hover:border-primary-400"}`}>
		{label}
	</button>
);

/**
 * Every release note the user may see, newest first, with a filter by component. Laid out like the
 * popup that shows new notes once. A plain page: nothing is marked seen.
 */
const WhatsNew: React.FC = () => {
	const [notes, setNotes] = useState<ReleaseNote[] | null>(null);
	const [failed, setFailed] = useState(false);
	const [filter, setFilter] = useState<string | null>(null);
	const [component, setComponent] = useState<string | null>(null);

	useEffect(() => {
		agent.ReleaseNotes.list()
			.then((response) => setNotes(response.data ?? []))
			.catch(() => setFailed(true));
	}, []);

	const selected = RELEASE_NOTE_FILTERS.find((f) => f.label === filter);
	const shown = useMemo(() => {
		const keys = component ? [component] : selected?.components.map((c) => c.key);
		return (notes ?? []).filter((n) => !keys || keys.includes(n.component));
	}, [notes, selected, component]);

	const choose = (label: string | null) => { setFilter(label); setComponent(null); };

	return (
		<div className="container mx-auto max-w-3xl py-8 px-2 sm:px-6">
			<div className="rounded-lg bg-white shadow-md ring-1 ring-black/5">
				<div className="border-b border-gray-200 px-6 py-4">
					<h1 className="text-xl font-bold text-gray-800">What's new</h1>
					<p className="mt-0.5 text-sm text-gray-500">Changes to LOVAMAP and its analysis tools, newest first.</p>

					<div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Filter by component">
						<Chip label="All" selected={filter === null} onClick={() => choose(null)} />
						{RELEASE_NOTE_FILTERS.map((f) => (
							<Chip key={f.label} label={f.label} selected={filter === f.label} onClick={() => choose(f.label)} />
						))}
					</div>
					{selected && selected.components.length > 1 && (
						<div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Filter by method">
							<Chip small label="Both methods" selected={component === null} onClick={() => setComponent(null)} />
							{selected.components.map((c) => (
								<Chip small key={c.key} label={c.method ?? c.key} selected={component === c.key} onClick={() => setComponent(c.key)} />
							))}
						</div>
					)}
				</div>

				<div className="px-6 divide-y divide-gray-100">
					{failed && <p className="py-6 text-gray-500">The release notes could not be loaded. Please try again later.</p>}
					{!failed && notes === null && <p className="py-6 text-gray-400">Loading...</p>}
					{!failed && notes !== null && shown.length === 0 && (
						<p className="py-6 text-gray-500">No release notes {filter ? "for this component " : ""}yet.</p>
					)}
					{shown.map((note) => <ReleaseNoteEntry key={note.id} note={note} />)}
				</div>
			</div>
		</div>
	);
};

export default WhatsNew;
