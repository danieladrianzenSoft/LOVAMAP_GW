import { ScaffoldGroup } from "./scaffoldGroup";
import { Tag } from "./tag";

export interface AiScaffoldGroupSearch {
    selectedTags: Tag[];
	selectedParticleSizes: number[];
	scaffoldGroups: ScaffoldGroup[];
	/** Shown above the results, for example when nothing matched exactly. */
	notice?: string | null;
}