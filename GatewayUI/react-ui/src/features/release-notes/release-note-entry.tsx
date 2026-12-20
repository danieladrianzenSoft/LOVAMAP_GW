import React from "react";
import { ReleaseNote, componentLabel, formatReleaseDate, kindLabel } from "../../app/models/releaseNote";

const KIND_CLASSES: Record<string, string> = {
	security: "bg-red-50 text-red-700 border-red-200",
	breaking: "bg-red-50 text-red-700 border-red-200",
	deprecation: "bg-amber-50 text-amber-700 border-amber-200",
	fix: "bg-gray-50 text-gray-600 border-gray-200",
};

/** A small label for the kind of a change: fix, feature, security... */
export const KindLabel: React.FC<{ kind: string }> = ({ kind }) => (
	<span className={`inline-block shrink-0 rounded border px-1.5 py-px text-[10px] font-medium uppercase tracking-wide ${KIND_CLASSES[kind] ?? "bg-primary-50 text-primary-700 border-primary-200"}`}>
		{kindLabel(kind)}
	</span>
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
			{note.changes.length > 0 && (
				<ul className="mt-2 space-y-1.5">
					{note.changes.map((change, i) => (
						<li key={i} className="flex items-start gap-2 text-sm text-gray-700">
							<KindLabel kind={change.kind} />
							<span>
								{change.text}
								{change.audience === "admins" && note.audience !== "admins" && (
									<span className="ml-1 text-xs text-amber-700">(administrators only)</span>
								)}
							</span>
						</li>
					))}
				</ul>
			)}
		</article>
	);
};

export default ReleaseNoteEntry;
