import Tag from "../tag/tag";
import { getStiffnessLabel } from "../../../constants/particle-stiffnesses";

interface SearchContextSummaryProps {
  aiSearchUsed: boolean;
  selectedTagNames: string[];
  selectedParticleSizeIds: number[];
  notice?: string | null;
}

export const SearchContextSummary: React.FC<SearchContextSummaryProps> = ({
  aiSearchUsed,
  selectedTagNames,
  selectedParticleSizeIds,
  notice
}) => {
  const hasFilters = selectedTagNames.length > 0 || selectedParticleSizeIds.length > 0;
  if (!aiSearchUsed || (!hasFilters && !notice)) {
    return null;
  }

  return (
    <div className="mt-2 px-3 py-2 text-sm">
		{hasFilters && <div className="flex flex-wrap gap-x-1 gap-y-1">
			<p>Based on your search prompt, the best-matching tags are:</p>
			{selectedTagNames.map((tag, index) => (
				<Tag key={`tag-${index}`} text={tag} displayText={getStiffnessLabel(tag)} />
			))}
			{selectedParticleSizeIds.map((tag, index) => (
				<Tag key={`size-${index}`} text={tag.toString() + "μm"} />
			))}
		</div>}
		{notice && <p className="mt-1 text-gray-500">{notice}</p>}
    </div>
  );
};