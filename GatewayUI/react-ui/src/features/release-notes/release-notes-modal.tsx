import React, { useEffect } from "react";
import { observer } from "mobx-react-lite";
import { Link } from "react-router-dom";
import { FaTimes } from "react-icons/fa";
import { useStore } from "../../app/stores/store";
import ReleaseNoteEntry from "./release-note-entry";

/**
 * Shows a logged-in user the release notes they have not seen, once. Dismissing marks them all seen on
 * the server, after which they are only on the "What's new" page: no badge, no popup, no toast.
 */
const ReleaseNotesModal: React.FC = () => {
	const { userStore, releaseNoteStore } = useStore();
	const userId = userStore.user?.id;
	const { unseen, dismiss, loadUnseen } = releaseNoteStore;

	useEffect(() => {
		if (userId) loadUnseen(userId);
	}, [userId, loadUnseen]);

	useEffect(() => {
		if (!userId || unseen.length === 0) return;
		const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") dismiss(); };
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [userId, unseen.length, dismiss]);

	if (!userId || unseen.length === 0) return null;

	return (
		<div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
			<div className="absolute inset-0 bg-black/40" onClick={dismiss} aria-hidden="true" />
			<div role="dialog" aria-modal="true" aria-labelledby="release-notes-title"
				className="relative flex max-h-[85vh] w-full max-w-2xl flex-col rounded-lg bg-white shadow-xl">
				<div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
					<h1 id="release-notes-title" className="text-xl font-bold text-gray-800">What's new</h1>
					<button onClick={dismiss} className="text-gray-400 hover:text-gray-600" aria-label="Close">
						<FaTimes />
					</button>
				</div>
				<div className="overflow-y-auto px-6 divide-y divide-gray-100">
					{unseen.map((note) => <ReleaseNoteEntry key={note.id} note={note} />)}
				</div>
				<div className="flex items-center justify-between gap-4 border-t border-gray-200 px-6 py-3">
					<Link to="/whats-new" onClick={dismiss} className="text-sm text-primary-700 hover:underline">
						All release notes
					</Link>
					<button onClick={dismiss} className="button-primary">Got it</button>
				</div>
			</div>
		</div>
	);
};

export default observer(ReleaseNotesModal);
