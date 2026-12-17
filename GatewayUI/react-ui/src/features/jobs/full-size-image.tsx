import React from 'react';

/** Opens in full size in a new tab. */
const FullSizeImage: React.FC<{ src: string; alt: string }> = ({ src, alt }) => (
	<a href={src} target="_blank" rel="noreferrer" title="Open in full size" className="block">
		<img src={src} alt={alt} className="block w-full rounded border border-gray-200 transition-colors hover:border-gray-400" />
	</a>
);

/** Without the type, a browser may download the image instead of opening it. */
export const createPngUrl = (blob: Blob): string => URL.createObjectURL(new Blob([blob], { type: 'image/png' }));

export default FullSizeImage;
