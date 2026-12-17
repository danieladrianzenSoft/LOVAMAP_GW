import React from 'react';
import { Citation } from '../../app/helpers/citations';

const CitationText: React.FC<{ citation: Citation }> = ({ citation }) => (
	<>
		<p>{citation.text}</p>
		<ul className="mt-2 space-y-1 text-xs text-gray-500">
			{citation.references.map(({ text, url }) => (
				<li key={text} className="break-words">
					{text}{url && <>{' '}<a href={url} target="_blank" rel="noreferrer" className="underline hover:text-gray-800">{url}</a></>}
				</li>
			))}
		</ul>
	</>
);

export default CitationText;
