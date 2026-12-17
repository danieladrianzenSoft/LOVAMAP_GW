import React from 'react';
import { observer } from 'mobx-react-lite';
import { LuPanelLeft } from 'react-icons/lu';
import { useStore } from '../../app/stores/store';

/** Hides or shows the sidebar. Desktop only: small screens use the hamburger menu. */
const SidebarToggle: React.FC = () => {
	const { commonStore } = useStore();
	const label = commonStore.isSidebarCollapsed ? 'Show sidebar' : 'Hide sidebar';

	return (
		<button
			type="button"
			className="hidden md:flex shrink-0 p-1.5 rounded-md text-gray-500 hover:text-gray-700 hover:bg-gray-200 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-400"
			onClick={() => commonStore.setSidebarCollapsed(!commonStore.isSidebarCollapsed)}
			aria-label={label}
			title={label}
		>
			<LuPanelLeft className="h-5 w-5" />
		</button>
	);
};

export default observer(SidebarToggle);
