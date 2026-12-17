interface Reference { text: string; url?: string }

/** What to write and cite in a publication. */
export interface Citation { text: string; references: Reference[] }

const CELLPOSE_SAM: Reference = {
	text: 'Pachitariu, M., Rariden, M., & Stringer, C. (2025). Cellpose-SAM: superhuman generalization for cellular segmentation. bioRxiv.',
	url: 'https://doi.org/10.1101/2025.04.28.651001',
};
const DINOV3: Reference = {
	text: 'Siméoni, O., Vo, H. V., Seitzer, M., et al. (2025). DINOv3. arXiv:2508.10104.',
	url: 'https://arxiv.org/abs/2508.10104',
};
const OPENCV: Reference = { text: "Bradski, G. (2000). The OpenCV Library. Dr. Dobb's Journal of Software Tools." };

export const LOVAMAP_CITATION: Citation = {
	text: 'Pores were identified and analyzed with LOVAMAP. Please cite Riley et al., 2023.',
	references: [{
		text: 'Riley, L., Cheng, P., & Segura, T. (2023). Identification and analysis of 3D pores in packed particulate materials. Nature Computational Science, 3, 975–992.',
		url: 'https://doi.org/10.1038/s43588-023-00551-x',
	}],
};

/** From BioMATCHA's README. Its model is not the one of monolayer jobs, so DINOv3 does not belong here. */
export const BIOMATCHA_CITATION: Citation = {
	text: 'Objects were segmented with BioMATCHA, using Cellpose 4.2.1.1 (model cpsam_v2, not retrained). Please cite Pachitariu et al., 2025.',
	references: [CELLPOSE_SAM],
};

/** From the fields in parameters_used of a monolayer result. Null if we do not know the method. */
export const getMonolayerCitation = (used?: { method?: string; expected_diameter_source?: string }): Citation | null => {
	if (used?.method === 'cellpose') return {
		text: "Particles were segmented with Cellpose 4.2.1.1 (model cpdino-vitb, not retrained), which is built on Meta's DINOv3. "
			+ 'Please cite Pachitariu et al., 2025 and Siméoni et al., 2025.',
		references: [CELLPOSE_SAM, DINOV3],
	};
	if (used?.method !== 'circles') return null;
	const text = 'Particle diameters were measured with the Hough circle transform in OpenCV 5.1.0. Please cite Bradski, 2000.';
	return used.expected_diameter_source === 'estimated'
		? {
			text: `${text} Cellpose estimated the approximate size, so please also cite Pachitariu et al., 2025 and Siméoni et al., 2025.`,
			references: [OPENCV, CELLPOSE_SAM, DINOV3],
		}
		: { text, references: [OPENCV] };
};
