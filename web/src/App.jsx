import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "./components/layout/AppLayout.jsx";
import RequireRole from "./components/layout/RequireRole.jsx";
import ErrorBoundary from "./components/ui/ErrorBoundary.jsx";
import Login from "./pages/Login.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Farmers from "./pages/Farmers.jsx";
import Validation from "./pages/Validation.jsx";
import Distributions from "./pages/Distributions.jsx";
import Requests from "./pages/Requests.jsx";
import Announcements from "./pages/Announcements.jsx";
import HarvestRedirect from "./components/validation/HarvestRedirect.jsx";
// Opened now and then: loaded when first opened (smaller first download).
const Reports = lazy(() => import("./pages/Reports.jsx"));
const Settings = lazy(() => import("./pages/Settings.jsx"));
const ActivityLog = lazy(() => import("./pages/ActivityLog.jsx"));
const PrintDistribution = lazy(() => import("./pages/PrintDistribution.jsx"));
const PrintReport = lazy(() => import("./pages/PrintReport.jsx"));
const pageLoading = <div className="agri-muted" style={{ padding: 24 }}>Loading…</div>;

// Two crash screens: this outer one catches anything outside a page (the
// layout, the print pages, Login); AppLayout puts one around each page so
// the top bar stays usable when a page breaks.
export default function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={pageLoading}>
      <Routes>
        <Route path="/login" element={<Login />} />
        {/* Print pages open in their own tab, outside AppLayout's checks:
            the distribution report is for both staff roles, reports are
            MAO Admin only (like the Reports page). */}
        <Route
          path="/print/distributions/:id"
          element={<RequireRole roles={["MAO Admin", "FA President"]}><PrintDistribution /></RequireRole>}
        />
        <Route path="/print/reports" element={<RequireRole roles={["MAO Admin", "FA President"]}><PrintReport /></RequireRole>} />

        <Route element={<AppLayout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/farmers" element={<Farmers />} />
          <Route path="/validation" element={<Validation />} />
          <Route path="/validation/:kind/:id" element={<Validation />} />
          <Route path="/distributions/:id?" element={<Distributions />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/harvest" element={<HarvestRedirect />} />
          <Route path="/reports" element={<Reports />} />
          {/* Commodities are managed in the distribution form now. */}
          <Route path="/commodities" element={<Navigate to="/distributions" replace />} />
          <Route path="/announcements" element={<Announcements />} />
          <Route path="/activity-log" element={<ActivityLog />} />
          <Route path="/settings" element={<Settings />} />
        </Route>

        <Route path="*" element={<Login />} />
      </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
