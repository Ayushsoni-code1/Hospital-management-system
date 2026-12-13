import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AdminSettingsPage } from './features/admin/AdminSettingsPage';
import { AuditLogsPage } from './features/admin/AuditLogsPage';
import { ReportsPage } from './features/admin/ReportsPage';
import { ServicesAndBillingPage } from './features/admin/ServicesAndBillingPage';
import { UsersPage } from './features/admin/UsersPage';
import { getDefaultRouteForRoles, useAuth } from './features/auth/authContextStore';
import { AuthProvider } from './features/auth/AuthProvider';
import { LoginPage } from './features/auth/LoginPage';
import { ProtectedRoute } from './features/auth/ProtectedRoute';
import { VerifyInvoicePage } from './features/billing/VerifyInvoicePage';
import { DoctorPage } from './features/doctor/DoctorPage';
import { AppShell } from './features/layout/AppShell';
import { ReceptionPage } from './features/reception/ReceptionPage';
import {
  PublicShowcaseDisabledPage,
  PublicShowcasePage,
} from './features/showcase/PublicShowcasePage';
import { ShowcaseDisplayPage } from './features/showcase/ShowcaseDisplayPage';
import { ShowcasePage } from './features/showcase/ShowcasePage';
import { queryClient } from './lib/queryClient';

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
      <Route path="*" element={<HomeRedirect />} />
    </Routes>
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
