import { QueryClientProvider } from '@tanstack/react-query';
import { Suspense, lazy } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { getDefaultRouteForRoles, useAuth } from './features/auth/authContextStore';
import { AuthProvider } from './features/auth/AuthProvider';
import { LoginPage } from './features/auth/LoginPage';
import { ProtectedRoute } from './features/auth/ProtectedRoute';
import { DoctorPage } from './features/doctor/DoctorPage';
import { AppShell } from './features/layout/AppShell';
import { ReceptionPage } from './features/reception/ReceptionPage';
import { queryClient } from './lib/queryClient';

const AdminSettingsPage = lazy(() =>
  import('./features/admin/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage })),
);
const AuditLogsPage = lazy(() =>
  import('./features/admin/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })),
);
const ReportsPage = lazy(() =>
  import('./features/admin/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const ServicesAndBillingPage = lazy(() =>
  import('./features/admin/ServicesAndBillingPage').then((m) => ({
    default: m.ServicesAndBillingPage,
  })),
);
const UsersPage = lazy(() =>
  import('./features/admin/UsersPage').then((m) => ({ default: m.UsersPage })),
);
const VerifyInvoicePage = lazy(() =>
  import('./features/billing/VerifyInvoicePage').then((m) => ({ default: m.VerifyInvoicePage })),
);
const ShowcaseDisplayPage = lazy(() =>
  import('./features/showcase/ShowcaseDisplayPage').then((m) => ({
    default: m.ShowcaseDisplayPage,
  })),
);
const ShowcasePage = lazy(() =>
  import('./features/showcase/ShowcasePage').then((m) => ({ default: m.ShowcasePage })),
);
const PublicShowcasePage = lazy(() =>
  import('./features/showcase/PublicShowcasePage').then((m) => ({
    default: m.PublicShowcasePage,
  })),
);
const PublicShowcaseDisabledPage = lazy(() =>
  import('./features/showcase/PublicShowcasePage').then((m) => ({
    default: m.PublicShowcaseDisabledPage,
  })),
);

function RouteLoadingFallback() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[40vh] items-center justify-center p-6 text-sm text-slate-600">
      {t('app.loading')}
    </div>
  );
}

function NotFoundPage() {
  const { t } = useTranslation();
  const { user, isLoading } = useAuth();
  if (isLoading) {
    return <RouteLoadingFallback />;
  }
  const target = user ? getDefaultRouteForRoles(user.roles) : '/login';
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md space-y-4 rounded-lg border border-slate-200 bg-white p-6 text-center shadow-xs">
        <p className="font-mono text-sm font-semibold text-teal-700">404</p>
        <h1 className="text-xl font-semibold text-slate-900">{t('app.notFoundTitle')}</h1>
        <p className="text-sm text-slate-600">{t('app.notFoundBody')}</p>
        <Link
          to={target}
          className="inline-flex min-h-10 items-center justify-center rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
        >
          {t('app.goHome')}
        </Link>
      </div>
    </div>
  );
}

function HomeRedirect() {
  const { user, isLoading } = useAuth();
  if (isLoading) {
    return null;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={getDefaultRouteForRoles(user.roles)} replace />;
}

function ShowcaseRouteHandler() {
  const { user, isLoading, publicSettings, hasAnyRole } = useAuth();
  if (isLoading) {
    return null;
  }
  if (user && hasAnyRole(['doctor', 'admin'])) {
    return (
      <AppShell>
        <ShowcasePage />
      </AppShell>
    );
  }
  if (publicSettings?.showcasePublic) {
    return <PublicShowcasePage />;
  }
  if (user) {
    return (
      <ProtectedRoute allowedRoles={['doctor', 'admin']}>
        <AppShell>
          <ShowcasePage />
        </AppShell>
      </ProtectedRoute>
    );
  }
  return <PublicShowcaseDisabledPage />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/verify/:token" element={<VerifyInvoicePage />} />
        <Route path="/showcase/display" element={<ShowcaseDisplayPage />} />
        <Route path="/showcase" element={<ShowcaseRouteHandler />} />

        <Route
          path="/reception"
          element={
            <ProtectedRoute allowedRoles={['receptionist', 'admin']}>
              <AppShell>
                <ReceptionPage />
              </AppShell>
            </ProtectedRoute>
          }
        />

        <Route
          path="/doctor"
          element={
            <ProtectedRoute allowedRoles={['doctor', 'admin']}>
              <AppShell>
                <DoctorPage />
              </AppShell>
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin/services"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <AppShell>
                <ServicesAndBillingPage />
              </AppShell>
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin/reports"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <AppShell>
                <ReportsPage />
              </AppShell>
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin/settings"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <AppShell>
                <AdminSettingsPage />
              </AppShell>
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin/users"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <AppShell>
                <UsersPage />
              </AppShell>
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin/audit"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <AppShell>
                <AuditLogsPage />
              </AppShell>
            </ProtectedRoute>
          }
        />

        <Route path="/" element={<HomeRedirect />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
          <Toaster richColors position="top-right" />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
