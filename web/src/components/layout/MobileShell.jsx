import { useState } from "react";
import PasswordReminder from "./PasswordReminder.jsx";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  ChevronRight,
  FileBarChart2,
  History,
  Home,
  Inbox,
  Megaphone,
  LogOut,
  Package,
  ShieldCheck,
  Settings,
  MapPin,
  Sprout,
  Truck,
  User as UserIcon,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext.jsx";
import NotificationBell from "./NotificationBell.jsx";
import ErrorBoundary from "../ui/ErrorBoundary.jsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";

// Mirrors the mobile app's MainTabs (Home/Farmers/Distributions always
// visible, everything else — including anything MAO-only — behind a More
// tab styled like the app's own MoreScreen) rather than trying to cram
// Topbar's full 6-item desktop nav into a bottom bar.
const TABS = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/farmers", label: "Farmers", icon: Users },
  { to: "/distributions", label: "Distributions", icon: Truck },
];

const MORE_ITEMS = [
  { to: "/validation", label: "Validation", icon: ShieldCheck, roles: ["MAO Admin", "FA President"] },
  { to: "/requests", label: "Requests", icon: Inbox, roles: ["MAO Admin", "FA President"] },
  { to: "/reports", label: "Reports", icon: FileBarChart2, roles: ["MAO Admin", "FA President"] },
  { to: "/announcements", label: "Announcements", icon: Megaphone, roles: ["MAO Admin", "FA President"] },
  // superOnly: the MAO Super Admin (and, for Sitios/Puroks, the FA President).
  { to: "/activity-log", label: "Activity Log", icon: History, roles: ["MAO Admin"], superOnly: true },
  { to: "/farmers?sitios=1", label: "Sitios/Puroks", icon: MapPin, roles: ["MAO Admin", "FA President"], superOnly: true },
  { to: "/settings", label: "Settings", icon: Settings, roles: ["MAO Admin", "FA President"] },
];

export default function MobileShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const role = user?.role ?? "MAO Admin";
  const moreItems = MORE_ITEMS.filter((item) => item.roles.includes(role) && (!item.superOnly || role !== "MAO Admin" || user?.isSuperAdmin));

  const [panel, setPanel] = useState(null); // "more" | "notif" | null

  useEscapeToClose(panel !== null, () => setPanel(null));

  function handleLogout() {
    setPanel(null);
    logout();
    navigate("/login");
  }

  return (
    <div className="agri-mshell">
      <header className="agri-mshell-header">
        <Link to="/" className="agri-mshell-logo">
          <Sprout size={22} color="var(--agri-primary)" />
          <span>AGRI<em>SHARE</em></span>
        </Link>
        <NotificationBell
          variant="sheet"
          open={panel === "notif"}
          onToggle={() => setPanel(panel === "notif" ? null : "notif")}
          onClose={() => setPanel(null)}
        />
      </header>

      <main className="agri-mshell-content">
        <PasswordReminder />
        <ErrorBoundary key={location.pathname.split("/")[1] ?? ""}>
          <Outlet />
        </ErrorBoundary>
      </main>

      <nav className="agri-mshell-tabbar">
        {TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => `agri-mshell-tab${isActive ? " active" : ""}`}>
            {({ isActive }) => (
              <>
                <span className={`agri-mshell-tab-icon${isActive ? " active" : ""}`}>
                  <Icon size={19} />
                </span>
                {label}
              </>
            )}
          </NavLink>
        ))}
        <button className="agri-mshell-tab" onClick={() => setPanel("more")}>
          <span className={`agri-mshell-tab-icon${panel === "more" ? " active" : ""}`}>
            <Package size={19} />
          </span>
          More
        </button>
      </nav>

      {panel === "more" && (
        <div className="agri-mshell-sheet">
          <div className="agri-mshell-sheet-header">
            <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>More</div>
            <button className="agri-mshell-close" onClick={() => setPanel(null)} aria-label="Close">
              <X size={18} />
            </button>
          </div>
          <div className="agri-mshell-sheet-body">
            <div className="agri-mshell-profile">
              <div className="agri-mshell-avatar">
                <UserIcon size={20} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>{user?.name ?? "Admin"}</div>
                <div className="agri-muted" style={{ fontSize: "0.75rem" }}>{user?.roleLabel ?? role}</div>
              </div>
            </div>

            <div className="agri-mshell-list">
              {moreItems.map(({ to, label, icon: Icon }) => (
                <Link key={to} to={to} className="agri-mshell-list-item" onClick={() => setPanel(null)}>
                  <Icon size={17} color="var(--agri-primary-dark)" />
                  <span style={{ flex: 1 }}>{label}</span>
                  <ChevronRight size={15} color="var(--agri-icon-muted)" />
                </Link>
              ))}
            </div>

            <button className="agri-mshell-logout" onClick={handleLogout}>
              <LogOut size={16} />
              Log Out
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
