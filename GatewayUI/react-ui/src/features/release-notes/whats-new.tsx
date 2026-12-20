import React, { useEffect, useMemo, useState } from "react";
import agent from "../../app/api/agent";
import { RELEASE_NOTE_COMPONENTS, ReleaseNote } from "../../app/models/releaseNote";
import ReleaseNoteEntry from "./release-note-entry";

/** Every release note the user may see, newest first, with a filter by component. A plain page: nothing is marked seen. */
const WhatsNew: React.FC = () => {
	const [notes, setNotes] = useState<ReleaseNote[] | null>(null);
	const [failed, setFailed] = useState(false);
	const [component, setComponent] = useState<string | null>(null);

	useEffect(() => {
		agent.ReleaseNotes.list()
			.then((response) => setNotes(response.data ?? []))
			.catch(() => setFailed(true));
	}, []);

	const shown = useMemo(
		() => (notes ?? []).filter((n) => !component || n.component === component),
		[notes, component]
	);

	const chip = (key: string | null, label: string) => (
		<button key={key ?? "all"} type="button" onClick={() => setComponent(key)} aria-pressed={component === key}
			className={`rounded-full border px-3 py-1 text-sm transition-colors ${component === key
				? "border-primary-600 bg-primary-600 text-white"
				: "border-gray-300 bg-white text-gray-700 hover:border-primary-400"}`}>
			{label}
		</button>
	);

	return (
		<div className="container mx-auto max-w-3xl py-8 px-6">
			<h1 className="text-3xl font-bold text-gray-700">What's new</h1>
			<p className="mt-1 text-sm text-gray-500">Changes to LOVAMAP and its analysis tools, newest first.</p>

			<div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Filter by component">
				{chip(null, "All")}
				{RELEASE_NOTE_COMPONENTS.map((c) => chip(c.key, c.label))}
			</div>

			<div className="mt-4 divide-y divide-gray-200">
				{failed && <p className="py-6 text-gray-500">The release notes could not be loaded. Please try again later.</p>}
				{!failed && notes === null && <p className="py-6 text-gray-400">Loading...</p>}
				{!failed && notes !== null && shown.length === 0 && (
					<p className="py-6 text-gray-500">No release notes {component ? "for this component " : ""}yet.</p>
				)}
				{shown.map((note) => <ReleaseNoteEntry key={note.id} note={note} />)}
			</div>
		</div>
	);
};

export default WhatsNew;
