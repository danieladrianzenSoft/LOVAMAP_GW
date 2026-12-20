import { makeAutoObservable, runInAction } from "mobx";
import agent from "../api/agent";
import { ReleaseNote } from "../models/releaseNote";

/**
 * Release notes the logged-in user has not seen. Shown once: dismissing them marks them seen on the server,
 * per user, and they are never shown as a notification again. The "What's new" page lists all of them.
 */
export default class ReleaseNoteStore {
	unseen: ReleaseNote[] = [];
	/** The user the unseen notes were asked for, so they are asked for once per login. */
	checkedForUserId: string | null = null;
	/** Every note the user may see, newest first, for the notifications menu. Null until loaded. */
	all: ReleaseNote[] | null = null;
	private allForUserId: string | null = null;

	constructor() {
		makeAutoObservable(this);
	}

	loadUnseen = async (userId: string) => {
		if (this.checkedForUserId === userId) return;
		this.checkedForUserId = userId;
		try {
			const response = await agent.ReleaseNotes.unseen();
			runInAction(() => {
				if (this.checkedForUserId === userId) this.unseen = response.data ?? [];
			});
		} catch {
			// Not worth bothering the user with: the notes are on the "What's new" page
		}
	};

	/** The notes for the notifications menu, asked for once per login. */
	loadAll = async (userId: string) => {
		if (this.allForUserId === userId) return;
		this.allForUserId = userId;
		try {
			const response = await agent.ReleaseNotes.list();
			runInAction(() => {
				if (this.allForUserId === userId) this.all = response.data ?? [];
			});
		} catch {
			runInAction(() => { if (this.allForUserId === userId) this.all = []; });
		}
	};

	dismiss = async () => {
		this.unseen = [];
		try {
			await agent.ReleaseNotes.markSeen();
		} catch {
			// Shown again next time, which is better than never
		}
	};

	/** On logout, so the next user is asked for theirs. */
	reset = () => {
		this.unseen = [];
		this.checkedForUserId = null;
		this.all = null;
		this.allForUserId = null;
	};
}
