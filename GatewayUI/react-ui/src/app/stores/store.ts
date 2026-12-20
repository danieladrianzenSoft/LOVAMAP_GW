import { createContext, useContext } from "react";
import CommonStore from "./commonStore";
import UserStore from "./userStore";
import ResourceStore from "./resourceStore";
import ScaffoldGroupStore from "./scaffoldGroupStore";
import DomainStore from "./domainStore";
import JobStore from "./jobStore";
import DescriptorStore from "./descriptorStore";
import SeedStore from "./seedStore";
import PublicationStore from "./publicationStore";
import BulkUploadStore from "./bulkUploadStore";
import DashboardStore from "./dashboardStore";
import ContentStore from "./contentStore";
import JobAdminStatsStore from "./jobAdminStatsStore";
import ReleaseNoteStore from "./releaseNoteStore";

interface Store {
	commonStore: CommonStore,
	userStore: UserStore,
	resourceStore: ResourceStore,
	seedStore: SeedStore,
	scaffoldGroupStore: ScaffoldGroupStore,
	descriptorStore: DescriptorStore,
	domainStore: DomainStore,
	jobStore: JobStore,
	publicationStore: PublicationStore,
	bulkUploadStore: BulkUploadStore,
	dashboardStore: DashboardStore,
	contentStore: ContentStore,
	jobAdminStatsStore: JobAdminStatsStore,
	releaseNoteStore: ReleaseNoteStore
}

export const store: Store = {
	commonStore: new CommonStore(),
	userStore: new UserStore(),
	resourceStore: new ResourceStore(),
	seedStore: new SeedStore(),
	scaffoldGroupStore: new ScaffoldGroupStore(),
	descriptorStore: new DescriptorStore(),
	domainStore: new DomainStore(),
	jobStore: new JobStore(),
	publicationStore: new PublicationStore(),
	bulkUploadStore: new BulkUploadStore(),
	dashboardStore: new DashboardStore(),
	contentStore: new ContentStore(),
	jobAdminStatsStore: new JobAdminStatsStore(),
	releaseNoteStore: new ReleaseNoteStore()
}

export const StoreContext = createContext(store);

export function useStore() {
	return useContext(StoreContext);
}