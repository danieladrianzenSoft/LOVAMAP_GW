import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import agent from "../../app/api/agent";
import { ReleaseNoteAdmin, componentLabel, formatReleaseDate } from "../../app/models/releaseNote";
import { KindLabel } from "../release-notes/release-note-entry";

/**
 * Release notes synced from LOVAMAP Core, with a switch to hide one from everyone. Core decides what
 * changed and when it is released; this page only decides whether the gateway shows it.
 */
const ReleaseNotesAdmin: React.FC = () => {
	const [notes, setNotes] = useState<ReleaseNoteAdmin[] | null>(null);
	const [syncing, setSyncing] = useState(false);
	const [expanded, setExpanded] = useState<string | null>(null);

	const load = async () => {
		try {
			setNotes((await agent.ReleaseNotes.adminList()).data ?? []);
		} catch {
			toast.error("Could not load the release notes");
			setNotes([]);
		}
	};

	useEffect(() => { load(); }, []);

	const toggle = async (note: ReleaseNoteAdmin) => {
		try {
			const updated = (await agent.ReleaseNotes.setHidden(note.id, !note.hiddenByAdmin)).data;
			setNotes((current) => current?.map((n) => (n.id === note.id ? updated : n)) ?? null);
		} catch {
			toast.error("Could not change the release note");
		}
	};

	const sync = async () => {
		setSyncing(true);
		try {
			const { added, updated, removed } = (await agent.ReleaseNotes.sync()).data;
			toast.success(`Synced: ${added} new, ${updated} updated, ${removed} no longer listed by Core`);
			await load();
		} catch (error: any) {
			toast.error(error?.message ?? "Could not reach LOVAMAP Core. The stored release notes are kept.");
		} finally {
			setSyncing(false);
		}
	};

	return (
		<div className="container mx-auto py-8 px-6">
			<div className="flex flex-wrap items-center justify-between gap-4 mb-2">
				<h1 className="text-3xl text-gray-700 font-bold">Release notes</h1>
				<button className="button-outline" onClick={sync} disabled={syncing}>
					{syncing ? "Syncing..." : "Sync with Core now"}
				</button>
			</div>
			<p className="text-sm text-gray-500 mb-6 max-w-3xl">
				Written in LOVAMAP Core and synced every 10 minutes. Entries for administrators, and changes for
				administrators, are never shown to users. Hidden entries are shown to no one.
			</p>

			{notes === null && <p className="text-gray-400">Loading...</p>}
			{notes?.length === 0 && <p className="text-gray-500">No release notes have been synced yet.</p>}

			<ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
				{notes?.map((note) => {
					const shown = !note.hiddenByAdmin && !note.removedFromCore;
					return (
						<li key={note.id} className="px-4 py-3">
							<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
								<button type="button" className="text-left flex-1 min-w-[16rem]" aria-expanded={expanded === note.id}
									onClick={() => setExpanded(expanded === note.id ? null : note.id)}>
									<span className={`font-medium ${shown ? "text-gray-800" : "text-gray-400 line-through"}`}>{note.title}</span>
									<span className="block text-xs text-gray-500">
										{componentLabel(note.component)} · {formatReleaseDate(note.date)} · {note.id}
									</span>
								</button>
								<div className="flex flex-wrap items-center gap-2 text-xs">
									{note.audience === "admins" && <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-700">Admins only</span>}
									{note.removedFromCore && <span className="rounded bg-gray-100 px-2 py-0.5 text-gray-600">No longer listed by Core</span>}
								</div>
								<label className="flex items-center gap-2 text-sm text-gray-700">
									<input type="checkbox" checked={note.hiddenByAdmin} onChange={() => toggle(note)} />
									Hidden
								</label>
							</div>
							{expanded === note.id && (
								<div className="mt-3 text-sm text-gray-700">
									{note.summary && <p className="mb-2">{note.summary}</p>}
									<ul className="space-y-1">
										{note.changes.map((c, i) => (
											<li key={i} className="flex items-start gap-2">
												<KindLabel kind={c.kind} />
												<span>{c.text}{c.audience === "admins" && <span className="ml-1 text-xs text-amber-700">(admins)</span>}</span>
											</li>
										))}
									</ul>
									<p className="mt-2 text-xs text-gray-400">
										First synced {new Date(note.firstSyncedAt).toLocaleString()} · last listed by Core {new Date(note.lastSyncedAt).toLocaleString()}
									</p>
								</div>
							)}
						</li>
					);
				})}
			</ul>
		</div>
	);
};

export default ReleaseNotesAdmin;
