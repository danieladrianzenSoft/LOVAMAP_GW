import React from 'react';

const VersionBadge: React.FC<{ version: string | null | undefined }> = ({ version }) => {
	if (!version) return null;
	return (
		<span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium tracking-wide bg-gray-100 text-gray-500 leading-none align-middle">
			{version}
		</span>
	);
};

export default VersionBadge;
