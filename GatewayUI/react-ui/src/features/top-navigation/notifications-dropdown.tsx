import { Menu, MenuButton, MenuItem, MenuItems, Transition } from '@headlessui/react';
import { observer } from 'mobx-react-lite';
import React, { Fragment, useEffect } from 'react';
import { FaRegBell } from 'react-icons/fa';
import History from '../../app/helpers/History';
import { useStore } from '../../app/stores/store';
import { componentLabel, formatReleaseDate } from '../../app/models/releaseNote';

const MENU_ANCHOR = { to: 'bottom end', gap: 8 } as const;
const SHOWN = 5;

/**
 * The bell next to the user icon: the latest release notes, and a link to the "What's new" page.
 * No unread badge: new notes are shown once in a popup after login (ReleaseNotesModal).
 */
const NotificationsDropdown: React.FC = () => {
	const { userStore, releaseNoteStore } = useStore();
	const userId = userStore.user?.id;
	const { all, loadAll } = releaseNoteStore;

	useEffect(() => {
		if (userId) loadAll(userId);
	}, [userId, loadAll]);

	const open = () => History.push('/whats-new');

	return (
		<div className="relative">
			<Menu>
				<MenuButton aria-label="Notifications"
					className="focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-opacity-75">
					<FaRegBell size="20" className="top-navigation-icon" />
				</MenuButton>
				<Transition as={Fragment}
					enter="transition ease-out duration-100" enterFrom="transform opacity-0 scale-95" enterTo="transform opacity-100 scale-100"
					leave="transition ease-in duration-75" leaveFrom="transform opacity-100 scale-100" leaveTo="transform opacity-0 scale-95">
					<MenuItems anchor={MENU_ANCHOR} className="dropdown-menu !w-80 max-h-[70vh]">
						<div className="flex items-center justify-between px-3 py-2">
							<span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Notifications</span>
							<MenuItem>
								<button onClick={open} className="text-xs font-medium text-primary-700 hover:underline data-[focus]:underline">
									View all
								</button>
							</MenuItem>
						</div>
						{all === null && <div className="px-3 py-3 text-sm text-gray-400">Loading...</div>}
						{all?.length === 0 && <div className="px-3 py-3 text-sm text-gray-500">No notifications yet.</div>}
						{all?.slice(0, SHOWN).map((note) => (
							<MenuItem key={note.id}>
								<button onClick={open} className="block w-full px-3 py-2 text-left hover:bg-gray-50 data-[focus]:bg-gray-50">
									<span className="block text-sm font-medium text-gray-800">{note.title}</span>
									<span className="block text-xs text-gray-500">
										{componentLabel(note.component)} · {formatReleaseDate(note.date)}
									</span>
									{note.summary && <span className="mt-0.5 block text-xs text-gray-600 line-clamp-2">{note.summary}</span>}
								</button>
							</MenuItem>
						))}
					</MenuItems>
				</Transition>
			</Menu>
		</div>
	);
};

export default observer(NotificationsDropdown);
