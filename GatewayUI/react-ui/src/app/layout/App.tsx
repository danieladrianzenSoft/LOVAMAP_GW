import React, { useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { useStore } from '../stores/store';
import HistoryRouter from '../helpers/HistoryRouter';
import history from '../helpers/History';
import TopNavigation from '../../features/top-navigation/top-navigation';
import SideBarMain from '../../features/sidebar-main/sidebar-main';
import { observer } from 'mobx-react-lite';
import History from '../helpers/History';
import { isWhiteBackgroundRoute } from '../helpers/routeTheme';
import { lazyPage, preloadWhenIdle } from '../helpers/lazyPage';
import LoadingSpinner from '../common/loading-spinner/loading-spinner';
import HomePage from '../../features/home/home-page';
import InstitutionalBanner from '../../features/common/institutional-banner';
import ReleaseNotesModal from '../../features/release-notes/release-notes-modal';
// RDF Explorer — moved to KnowledgeBase UI
// import RdfExplorer from '../../features/rdf-explorer/RdfExplorer';

// Pages are downloaded when first opened, so the homepage doesn't wait for
// the 3D viewer, Plotly, xlsx and the rest. The shell above stays eager.
const LoginPage = lazyPage(() => import('../../features/login/login'));
const RegisterPage = lazyPage(() => import('../../features/register/register'));
const ExploreScreen = lazyPage(() => import('../../features/explore-screen/explore-screen'));
const LearnLayout = lazyPage(() => import('../../features/learn-screen/learn-layout'));
const DescriptorsTab = lazyPage(() => import('../../features/learn-screen/descriptors-tab'));
const Documentation = lazyPage(() => import('../../features/documentation/documentation'));
const CmsPage = lazyPage(() => import('../../features/common/cms-page'));
const CreateExperiments = lazyPage(() => import('../../features/create-experiments-screen/create-experiments'));
const ScaffoldGroupUploads = lazyPage(() => import('../../features/scaffold-groups/scaffold-group-uploads'));
const Visualization = lazyPage(() => import('../../features/visualization/visualization'));
const TestVisualization = lazyPage(() => import('../../features/visualization/test-visualization'));
const ScreenshotViewer = lazyPage(() => import('../../features/visualization/screenshot-viewer'));
const ResetPasswordForm = lazyPage(() => import('../../features/user/reset-password'));
const ForgotPasswordForm = lazyPage(() => import('../../features/user/forgot-password'));
const ConfirmEmailPage = lazyPage(() => import('../../features/user/confirm-email'));
const EmailNotConfirmed = lazyPage(() => import('../../features/user/email-not-confirmed'));
const SettingsScreen = lazyPage(() => import('../../features/settings-screen/settings-screen'));
const AdminUtilities = lazyPage(() => import('../../features/admin/admin-utilities'));
const BulkUploadPage = lazyPage(() => import('../../features/bulk-upload/bulk-upload-page'));
const DescriptorCalculator = lazyPage(() => import('../../features/descriptors/descriptor-calculator'));
const ExploreData = lazyPage(() =>
  import('../../features/explore-data/explore-data').then((m) => ({ default: m.ExploreData })),
);
const Publications = lazyPage(() => import('../../features/publications/publications'));
const PublicationData = lazyPage(() => import('../../features/publications/publication-data'));
const JobsMain = lazyPage(() => import('../../features/jobs/jobs-main'));
const JobList = lazyPage(() => import('../../features/jobs/job-list'));
const JobVisualization = lazyPage(() => import('../../features/jobs/job-visualization'));
const RunSegmentation = lazyPage(() => import('../../features/jobs/run-segmentation'));
const Dashboard = lazyPage(() => import('../../features/dashboard/Dashboard'));
const ScaffoldGroupPreviewPage = lazyPage(() => import('../../features/scaffold-groups/scaffold-group-preview-page'));
const ContentEditorList = lazyPage(() => import('../../features/admin/content-editor-list'));
const ContentEditor = lazyPage(() => import('../../features/admin/content-editor'));
const DescriptorTypeEditor = lazyPage(() => import('../../features/admin/descriptor-type-editor'));
const DomainManagerPage = lazyPage(() => import('../../features/admin/domain-manager/domain-manager-page'));
const WhatsNew = lazyPage(() => import('../../features/release-notes/whats-new'));

// Light pages a visitor is likely to open next, downloaded once the browser
// is idle so opening them feels instant. Keep pages that pull in Plotly or
// three.js out of this list (Explore does, through its histograms): on a
// phone that would be megabytes nobody asked for.
const LIKELY_NEXT_PAGES = [JobsMain, LearnLayout, CmsPage, Documentation, Publications, LoginPage];

const App: React.FC = () => {
  const { commonStore, userStore } = useStore();

  useEffect(() => {
    if (commonStore.isLoggedIn) {
      userStore.getCurrentUser().catch(() => {
        commonStore.setToken(null);
      });
    }
  }, [commonStore, userStore]);

  useEffect(() => preloadWhenIdle(LIKELY_NEXT_PAGES), []);

  return (
    <HistoryRouter history={history}>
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
      <React.Suspense fallback={<LoadingSpinner className="min-h-screen" />}>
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
      </React.Suspense>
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
          {/* Inner boundary: the sidebar and top bar stay while a page loads */}
          <React.Suspense fallback={<LoadingSpinner className="py-20" />}>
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
            {/* Release notes are a section of the Content page */}
            <Route path="/admin/release-notes" element={<Navigate to="/admin/content" replace />}/>
            {/* RDF Explorer — moved to KnowledgeBase UI */}
            {/* <Route path="/rdf-explorer" element={<ProtectedRoute requiredRole="administrator" element={<RdfExplorer />} />}/> */}
            <Route path="/settings" element={<ProtectedRoute element={<SettingsScreen />} />}/>
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
          </React.Suspense>
        </div>
      </div>
    </div>
  );
});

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
