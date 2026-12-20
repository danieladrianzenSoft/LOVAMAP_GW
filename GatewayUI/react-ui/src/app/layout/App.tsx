import React, { useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { useStore } from '../stores/store';
import HistoryRouter from '../helpers/HistoryRouter';
import history from '../helpers/History';
import LoginPage from '../../features/login/login';
import RegisterPage from '../../features/register/register';
import ExploreScreen from '../../features/explore-screen/explore-screen';
import LearnLayout from '../../features/learn-screen/learn-layout';
import DescriptorsTab from '../../features/learn-screen/descriptors-tab';
import Documentation from '../../features/documentation/documentation';
import CmsPage from '../../features/common/cms-page';
import CreateExperiments from '../../features/create-experiments-screen/create-experiments';
import TopNavigation from '../../features/top-navigation/top-navigation';
import SideBarMain from '../../features/sidebar-main/sidebar-main';
import { observer } from 'mobx-react-lite';
import ScaffoldGroupUploads from '../../features/scaffold-groups/scaffold-group-uploads';
import Visualization from '../../features/visualization/visualization';
import TestVisualization from '../../features/visualization/test-visualization';
import History from '../helpers/History';
import ScreenshotViewer from '../../features/visualization/screenshot-viewer';
import ResetPasswordForm from '../../features/user/reset-password';
import ForgotPasswordForm from '../../features/user/forgot-password';
import ConfirmEmailPage from '../../features/user/confirm-email';
import EmailNotConfirmed from '../../features/user/email-not-confirmed';
import SettingsScreen from '../../features/settings-screen/settings-screen';
import AdminUtilities from '../../features/admin/admin-utilities';
import BulkUploadPage from '../../features/bulk-upload/bulk-upload-page';
import DescriptorCalculator from '../../features/descriptors/descriptor-calculator';
import { ExploreData } from '../../features/explore-data/explore-data';
import Publications from '../../features/publications/publications';
import PublicationData from '../../features/publications/publication-data';
import JobsMain from '../../features/jobs/jobs-main';
import JobList from '../../features/jobs/job-list';
import JobVisualization from '../../features/jobs/job-visualization';
import RunSegmentation from '../../features/jobs/run-segmentation';
import Dashboard from '../../features/dashboard/Dashboard';
// RDF Explorer — moved to KnowledgeBase UI
// import RdfExplorer from '../../features/rdf-explorer/RdfExplorer';
import { isWhiteBackgroundRoute } from '../helpers/routeTheme';
import { canonicalUrl, pageName, pageTitle } from '../helpers/pageTitle';
import ScaffoldGroupPreviewPage from '../../features/scaffold-groups/scaffold-group-preview-page';
import HomePage from '../../features/home/home-page';
import InstitutionalBanner from '../../features/common/institutional-banner';
import ContentEditorList from '../../features/admin/content-editor-list';
import ContentEditor from '../../features/admin/content-editor';
import DescriptorTypeEditor from '../../features/admin/descriptor-type-editor';
import DomainManagerPage from '../../features/admin/domain-manager/domain-manager-page';
import ReleaseNotesAdmin from '../../features/admin/release-notes-admin';
import ReleaseNotesModal from '../../features/release-notes/release-notes-modal';
import WhatsNew from '../../features/release-notes/whats-new';

const App: React.FC = () => {
  const { commonStore, userStore } = useStore();

  useEffect(() => {
    if (commonStore.isLoggedIn) {
      userStore.getCurrentUser().catch(() => {
        commonStore.setToken(null);
      });
    }
  }, [commonStore, userStore]);

  return (
    <HistoryRouter history={history}>
      <PageTitle />
      <Toaster
        position="bottom-right"
        reverseOrder={false}
        toastOptions={{
          duration: 4000,
          style: {
            background: '#fff',
            color: '#333',
          },
          success: {
            iconTheme: {
              primary: '#000',
              secondary: '#fff',
            },
          },
        }}
      />
      <ReleaseNotesModal />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/confirm-email" element={<ConfirmEmailPage />} />
        <Route path="/email-not-confirmed" element={<EmailNotConfirmed />} />
        <Route path="/reset-password" element={<ResetPasswordForm />} />
        <Route path="/forgot-password" element={<ForgotPasswordForm />} />
        <Route path="/preview/scaffold-group/:id" element={<ScaffoldGroupPreviewPage />} />
        <Route path="/" element={<HomePage />} />
        <Route path="/*" element={<MainLayout />} />
      </Routes>
    </HistoryRouter>
  );
};

const MainLayout: React.FC = observer(() => {
  // const [isSidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const contentBgClass = isWhiteBackgroundRoute(location.pathname)
    ? 'bg-white'
    : 'bg-secondary-50';

  return (
    <div className="main-layout">
      <SideBarMain />
      <div className={`flex-1 overflow-y-auto overflow-x-auto ${contentBgClass}`}>
        <InstitutionalBanner size="small" />
        <TopNavigation />
        <div className="pt-2 pb-8 px-2">
          <Routes>
            <Route path="/visualize" element={<Visualization />} />
            <Route path="/visualize/:scaffoldId" element={<Visualization />} />
            <Route path="/test-visualization" element={<TestVisualization />} />
            <Route path="/tutorials" element={<LearnLayout />}>
              <Route path="descriptors" element={<DescriptorsTab />} />
              <Route path=":slug" element={<CmsPage />} />
            </Route>
            <Route path="/documentation" element={<Documentation />}>
              <Route path=":slug" element={<CmsPage />} />
            </Route>
            <Route path="/explore" element={<ExploreScreen />} />
            <Route path="/data" element={<ExploreData />} />
            <Route path="/data/:scaffoldGroupId" element={<ExploreData />} />
            <Route path="/descriptor-calculator" element={<DescriptorCalculator />} />
            <Route path="/publications" element={<Publications />} />
            <Route path="/whats-new" element={<WhatsNew />} />
            <Route path="/publications/:publicationId/data" element={<PublicationData />} />
            <Route path="/download" element={<ProtectedRoute element={<CreateExperiments />} />} />
            <Route path="/experiments" element={<RedirectToDownload />} />
            <Route path="/my-scaffolds" element={<ProtectedRoute element={<ScaffoldGroupUploads />} />} />
            <Route path="/run" element={<JobsMain />} />
            <Route path="/jobs/:jobId/visualize" element={<ProtectedRoute element={<JobVisualization />} />} />
            <Route path="/jobs/*" element={<ProtectedRoute element={<JobList />} />}  />
            <Route path="/segment" element={<ProtectedRoute element={<RunSegmentation />} />} />
            <Route path="/screenshots/:scaffoldId" element={<ProtectedRoute requiredRole="administrator" element={<ScreenshotViewer />} />} />
            <Route path="/admin" element={<ProtectedRoute requiredRole="administrator" element={<AdminUtilities />} />}/>
            <Route path="/bulk-upload" element={<ProtectedRoute requiredRole="administrator" element={<BulkUploadPage />} />}/>
            <Route path="/dashboard" element={<ProtectedRoute requiredRole="administrator" element={<Dashboard />} />}/>
            <Route path="/admin/content" element={<ProtectedRoute requiredRole="administrator" element={<ContentEditorList />} />}/>
            <Route path="/admin/content/:slug" element={<ProtectedRoute requiredRole="administrator" element={<ContentEditor />} />}/>
            <Route path="/admin/descriptors" element={<ProtectedRoute requiredRole="administrator" element={<DescriptorTypeEditor />} />}/>
            <Route path="/admin/domain-manager" element={<ProtectedRoute requiredRole="administrator" element={<DomainManagerPage />} />}/>
            <Route path="/admin/release-notes" element={<ProtectedRoute requiredRole="administrator" element={<ReleaseNotesAdmin />} />}/>
            {/* RDF Explorer — moved to KnowledgeBase UI */}
            {/* <Route path="/rdf-explorer" element={<ProtectedRoute requiredRole="administrator" element={<RdfExplorer />} />}/> */}
            <Route path="/settings" element={<ProtectedRoute element={<SettingsScreen />} />}/>
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </div>
      </div>
    </div>
  );
});

/**
 * The tab title and canonical address of each page, for search engines (which run the app) and bookmarks.
 * Link previews don't run the app: they use the tags in public/index.html.
 */
const PageTitle: React.FC = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pageTitle(pageName(pathname));
    document.querySelector('link[rel="canonical"]')?.setAttribute('href', canonicalUrl(pathname));
  }, [pathname]);
  return null;
};

// The old address. Links to it can contain a selection.
const RedirectToDownload = () => <Navigate to={{ pathname: '/download', search: useLocation().search }} replace />;

const ProtectedRoute = observer(({ element, requiredRole }: { element: JSX.Element, requiredRole?: string }) => {
  const { commonStore, userStore } = useStore();
  const isLoggedIn = commonStore.isLoggedIn;
  const userRoles = userStore.user?.roles || [];
  const location = useLocation();

  useEffect(() => {
    if (!isLoggedIn) {
      const redirectPath = encodeURIComponent(location.pathname);
      History.replace(`/login?redirect=${redirectPath}`);
    }
  }, [isLoggedIn, location.pathname]);

  const isAuthorized = !requiredRole || userRoles.includes(requiredRole);

  return isLoggedIn && isAuthorized ? element : null;
});

export default observer(App);
