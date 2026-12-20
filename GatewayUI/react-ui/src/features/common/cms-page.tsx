import React, { useEffect } from "react";
import { useParams } from "react-router-dom";
import { useContentPage } from "../../app/common/hooks/useContentPage";
import ContentRenderer from "./content-renderer";
import { pageTitle } from "../../app/helpers/pageTitle";

const CmsPage: React.FC = () => {
	const { slug } = useParams<{ slug: string }>();
	const { page, loading } = useContentPage(slug || "");

	// A tutorial or doc is found by its own title, not "Tutorials"
	useEffect(() => {
		if (page) document.title = pageTitle(page.title);
	}, [page]);

	if (loading) return <div className="container mx-auto py-8 px-6 text-gray-400">Loading...</div>;
	if (!page) return <div className="container mx-auto py-8 px-6 text-gray-500">Page not found</div>;

	return <ContentRenderer page={page} />;
};

export default CmsPage;
