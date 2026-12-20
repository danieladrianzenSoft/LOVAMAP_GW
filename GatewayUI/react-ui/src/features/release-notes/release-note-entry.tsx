import React from "react";
import { ReleaseNote, ReleaseNoteChange, componentLabel, formatReleaseDate, groupChanges } from "../../app/models/releaseNote";

/** Kinds that may need action are in red. */
const URGENT = ["breaking", "security"];

/**
 * The changes of a release note under a small heading per kind (New, Fixed...).
 * `markAdmins`: say which changes only administrators see.
 */
export const ChangeList: React.FC<{ changes: ReleaseNoteChange[]; markAdmins?: boolean }> = ({ changes, markAdmins }) => (
	<div className="mt-2 space-y-2">
		{groupChanges(changes).map((group) => (
			<section key={group.kind} aria-label={group.label}>
				<h4 className={`text-[11px] font-semibold uppercase tracking-wide ${URGENT.includes(group.kind) ? "text-red-700" : "text-gray-500"}`}>
					{group.label}
				</h4>
				<ul className="mt-0.5 list-disc space-y-1 pl-5 text-sm text-gray-700 marker:text-gray-400">
					{group.changes.map((change, i) => (
						<li key={i}>
							{change.text}
							{markAdmins && change.audience === "admins" && (
								<span className="ml-1 text-xs text-amber-700">(administrators only)</span>
							)}
						</li>
					))}
				</ul>
			</section>
		))}
	</div>
);

/** One release note: title, summary and its changes. */
const ReleaseNoteEntry: React.FC<{ note: ReleaseNote; headingLevel?: "h2" | "h3" }> = ({ note, headingLevel = "h2" }) => {
	const Heading = headingLevel;
	return (
		<article className="py-4" aria-label={note.title}>
			<div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<Heading className="text-lg font-semibold text-gray-800">{note.title}</Heading>
				{note.audience === "admins" && (
					<span className="text-xs font-medium text-amber-700">Administrators only</span>
				)}
			</div>
			<p className="text-xs text-gray-500 mt-0.5">
				{componentLabel(note.component)} · {formatReleaseDate(note.date)}
			</p>
			{note.summary && <p className="mt-2 text-sm text-gray-700">{note.summary}</p>}
			{note.changes.length > 0 && <ChangeList changes={note.changes} markAdmins={note.audience !== "admins"} />}
		</article>
	);
};

export default ReleaseNoteEntry;
