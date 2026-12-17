import React from 'react';
import { FaGithub } from 'react-icons/fa';

/** Only public repositories. */
const REPOSITORIES = [
	{ name: 'LOVAMAP', detail: 'MATLAB', url: 'https://github.com/seguralab/lovamap' },
	{ name: '3D Particle Segmentation', detail: 'watershed method, Python', url: 'https://github.com/seguralab/3d-particle-segmentation' },
];

const RunItYourself: React.FC = () => (
	<section>
		<h2 className="text-sm font-semibold text-gray-700">Run it yourself</h2>
		<ul className="mt-2 space-y-1 text-sm">
			{REPOSITORIES.map(({ name, detail, url }) => (
				<li key={url}>
					<a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-gray-800 hover:underline">
						<FaGithub className="shrink-0 text-gray-500" aria-hidden="true" />
						<span>{name} <span className="text-gray-500">({detail})</span></span>
					</a>
				</li>
			))}
		</ul>
	</section>
);

export default RunItYourself;
