import React, { useState } from 'react';
import CanvasViewer from '../visualization/canvas-viewer';

/** The color of particles next to colored pores, so that nobody mixes them up. */
export const PARTICLE_COLOR = '#E7F6E3';

const LABELS = {
	particles: { title: 'Particles', detail: null },
	pores: { title: 'Pores', detail: 'the space between particles' },
};

interface JobMeshViewerProps {
	blobUrl: string;
	content: keyof typeof LABELS;
	/** One color for the whole mesh, instead of one per object */
	color?: string;
}

const JobMeshViewer: React.FC<JobMeshViewerProps> = ({ blobUrl, content, color }) => {
	const [hiddenIds] = useState<Set<string>>(() => new Set());

	const meshes = [
		{
			url: blobUrl,
			category: content === 'pores' ? 1 : 0,
			visible: true,
			dimmed: color != null,
			dimmedOptions: { color, opacity: 1 },
			hiddenIds,
			selectedEntity: null,
			onEntityClick: () => {},
			onEntityRightClick: () => {},
		},
	];

	return (
		<div className="h-80 border rounded-lg relative bg-gray-50 overflow-hidden">
			<CanvasViewer meshes={meshes} />
			<div className="pointer-events-none absolute left-3 top-3 rounded bg-white/90 px-2 py-1 text-sm shadow-sm">
				<span className="font-semibold text-gray-800">{LABELS[content].title}</span>
				{LABELS[content].detail && <span className="text-gray-500"> ({LABELS[content].detail})</span>}
			</div>
		</div>
	);
};

export default JobMeshViewer;
