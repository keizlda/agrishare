import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Users, UserCheck, UserX, Truck, ShieldCheck, FilePlus, UserPlus, ClipboardList, Eye, Megaphone, Newspaper } from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import {
  computeDistributionByCommodity,
  computeDistributionTrend,
  computeFarmerStats,
  computeSubmissionStats,
} from "../data/mockData.js";
import { listFarmers } from "../lib/api/farmers.js";
import { listDistributions } from "../lib/api/distributions.js";
import { isCompleted } from "../lib/distributionStatus.js";
import { formatDate } from "../lib/dates.js";
import { formatItemsTotal, formatQuantity, totalsByCommodity } from "../lib/quantity.js";
import { listCommodities } from "../lib/api/commodities.js";
import { listSubmissions } from "../lib/api/cropValidation.js";
import { listRequests } from "../lib/api/requests.js";
import { listHarvestReports } from "../lib/api/harvest.js";
import { useFitCount } from "../hooks/useFitCount.js";
import Toast from "../components/ui/Toast.jsx";
import { friendlyError } from "../lib/friendlyError.js";
import MiniStat from "../components/ui/MiniStat.jsx";
import AnnouncementModal from "../components/announcements/AnnouncementModal.jsx";
import BarangayFilter from "../components/lists/BarangayFilter.jsx";
import { useBarangays } from "../hooks/useBarangays.js";
import { inBarangay } from "../lib/listMatch.js";
import { fetchCached, peek } from "../lib/dataCache.js";

// Proof-of-planting submission statuses (validation never applies to a
// farmer as a person — a farmer is only Active or Inactive).
const SUBMISSION_SEGMENTS = [
  { key: "approved", label: "Approved", color: "var(--agri-primary)" },
  { key: "pending", label: "Pending", color: "var(--agri-orange)" },
  { key: "rejected", label: "Rejected", color: "var(--agri-red-soft)" },
];
const AXIS_TICK = { fontSize: 12, fill: "var(--agri-text-muted)" };
const TOOLTIP_STYLE = { borderRadius: 10, border: "1px solid var(--agri-border)", background: "var(--agri-card)", fontSize: 13 };
const MAX_ROWS = 5;

function greetingFor(date) {
  const h = date.getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// When the Dashboard fills the viewport instead of scrolling — must match the
// fill-mode @media block in theme.css's Dashboard section.
const FILL_QUERY = "(min-width: 1280px) and (min-height: 620px), (min-width: 1024px) and (min-height: 800px)";

// Full-height layout (desktop): chart + validation, then the three
// list/action cards — see the "Dashboard" section of theme.css.
// Female and male farmers, with their share: one bar split in two.
function SexSplit({ female, male }) {
  const total = female + male;
  const share = (n) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <div className="agri-dash-sex" role="group" aria-label="Farmers by sex">
      <div className="agri-dash-sex-head">
        <span className="agri-dash-sex-label"><span className="agri-dash-sex-dot female" />Female <strong>{female.toLocaleString()}</strong> <span className="agri-muted">({share(female)}%)</span></span>
        <span className="agri-dash-sex-label"><span className="agri-dash-sex-dot male" />Male <strong>{male.toLocaleString()}</strong> <span className="agri-muted">({share(male)}%)</span></span>
      </div>
      <div className="agri-dash-sex-bar" role="img" aria-label={`${female} female (${share(female)}%), ${male} male (${share(male)}%)`}>
        {total > 0 ? (
          <>
            <div className="agri-dash-sex-part female" style={{ width: `${(female / total) * 100}%` }} />
            <div className="agri-dash-sex-part male" style={{ width: `${(male / total) * 100}%` }} />
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // Cached per loader (lib/dataCache.js): the figures show at once on a
  // return visit and refresh quietly.
  const [allFarmers, setFarmers] = useState(() => peek(listFarmers) ?? []);
  const [allDistributions, setDistributions] = useState(() => peek(listDistributions) ?? []);
  const [commodities, setCommodities] = useState(() => peek(listCommodities) ?? []);
  const [allSubmissions, setSubmissions] = useState(() => peek(listSubmissions) ?? []);
  // The commodity (in one unit) shown in the monthly chart.
  const [trendKey, setTrendKey] = useState("");
  const [allRequests, setRequests] = useState(() => peek(listRequests) ?? []);
  const [allHarvests, setHarvests] = useState(() => peek(listHarvestReports) ?? []);
  // Every card, chip and chart follows the barangay (a Farmers' Association
  // President's own barangay: the database only returns its records).
  const barangays = useBarangays();
  const [barangay, setBarangay] = useState("all");
  const inScope = (id, text) => inBarangay(barangays, barangay, id, text);
  const farmers = allFarmers.filter((f) => inScope(f.barangayId, f.barangay));
  const distributions = allDistributions.filter((d) => inScope(d.barangayId, d.barangay));
  const submissions = allSubmissions.filter((s) => inScope(s.farmer?.barangayId, s.farmer?.barangay));
  const requests = allRequests.filter((r) => inScope(r.barangayId, r.barangay));
  const harvests = allHarvests.filter((h) => inScope(h.barangayId, h.barangay));
  const [showAnnouncement, setShowAnnouncement] = useState(false);
  const [toast, setToast] = useState(null);
  // First load failure, shown above the cards (the figures would otherwise
  // just read as zeros).
  const [loadError, setLoadError] = useState("");
  const recentListRef = useRef(null);
  const commodityListRef = useRef(null);

  const isMAO = user?.role !== "FA President";

  const loadFailed = (err) => setLoadError((prev) => prev || friendlyError(err, "Some dashboard figures couldn't be loaded. Please try again."));

  useEffect(() => {
    fetchCached(listFarmers).then(setFarmers).catch(loadFailed);
    fetchCached(listDistributions).then(setDistributions).catch(loadFailed);
    fetchCached(listCommodities).then(setCommodities).catch(loadFailed);
  }, []);

  // Proof-of-planting submissions (the donut, for both roles — staff can read
  // them) and the welcome-bar chips, from the same lists and status rules the
  // Validation and Requests pages use. Reviewing submissions is MAO-only;
  // requests "to review" are Forwarded ones for the admin, Pending for the FA.
  useEffect(() => {
    fetchCached(listSubmissions).then(setSubmissions).catch(loadFailed);
    fetchCached(listRequests).then(setRequests).catch(loadFailed);
    fetchCached(listHarvestReports).then(setHarvests).catch(loadFailed);
  }, [isMAO]);

  const stats = computeFarmerStats(farmers);
  // Female and male farmers (the barangay chosen above; a Farmers'
  // Association President's own barangay).
  const female = farmers.filter((f) => f.sex === "Female").length;
  const male = farmers.filter((f) => f.sex === "Male").length;
  const subStats = computeSubmissionStats(submissions);
  const pct = (n) => (subStats.total ? Math.round((n / subStats.total) * 100) : 0);
  const donutData = subStats.total
    ? SUBMISSION_SEGMENTS.map((seg) => ({ name: seg.label, value: subStats[seg.key], color: seg.color }))
    : [{ name: "No submissions yet", value: 1, color: "var(--agri-divider)" }];

  // Distribution Overview and Top Commodities count Completed distributions
  // only (items released and signed for).
  const completedDistributions = distributions.filter(isCompleted);
  // The monthly chart shows one commodity in one unit at a time (the most
  // distributed first): different commodities or units are never added up.
  const trendOptions = totalsByCommodity(completedDistributions.flatMap((d) => d.items)).sort((a, b) => b.quantity - a.quantity);
  const trendChoice = trendOptions.find((t) => t.key === trendKey) ?? trendOptions[0] ?? null;
  const { year: trendYear, trend: distributionTrend } = computeDistributionTrend(completedDistributions, trendChoice?.key ?? "\u0000none");
  const distributionByCommodity = computeDistributionByCommodity(commodities, completedDistributions, MAX_ROWS);
  const rankedCommodities = [...distributionByCommodity].sort((a, b) => b.value - a.value);
  const maxCommodity = rankedCommodities[0]?.value ?? 1;
  const trendUnit = trendChoice?.unit ?? "";
  // A commodity given in more than one unit is listed once per unit.
  const multiUnit = new Set(rankedCommodities.filter((c, i, all) => all.findIndex((x) => x.name === c.name) !== i).map((c) => c.name));

  // Each list shows as many rows as its card has room for (up to 5).
  const recentFit = useFitCount(recentListRef, { max: MAX_ROWS, query: FILL_QUERY, remeasureKey: Math.min(distributions.length, MAX_ROWS) });
  const commodityFit = useFitCount(commodityListRef, { max: MAX_ROWS, query: FILL_QUERY, remeasureKey: Math.min(rankedCommodities.length, MAX_ROWS) });
  const recent = distributions.slice(0, recentFit);
  const topCommodities = rankedCommodities.slice(0, commodityFit);

  const ongoing = distributions.filter((d) => d.status === "Ongoing").length;
  const toReview = requests.filter((r) => r.status === "Pending").length;
  const harvestToReview = harvests.filter((h) => h.statusKey === "pending").length;
  const chips = [
    isMAO && { count: subStats.pending, label: plural(subStats.pending, "submission to review", "submissions to review"), to: "/validation?type=planting", dot: "var(--agri-orange)" },
    { count: ongoing, label: plural(ongoing, "ongoing distribution", "ongoing distributions"), to: "/distributions?status=Ongoing", dot: "var(--agri-teal)" },
    { count: toReview, label: plural(toReview, "request to review", "requests to review"), to: "/requests?status=pending", dot: "var(--agri-blue)" },
    isMAO && { count: harvestToReview, label: plural(harvestToReview, "harvest report to review", "harvest reports to review"), to: "/validation?type=harvest", dot: "var(--agri-primary)" },
  ].filter((c) => c && c.count > 0);

  return (
    <>
      <div className="agri-dash">
        {loadError && (
          <div className="agri-pill red" style={{ display: "block", padding: "8px 12px" }} role="alert">{loadError}</div>
        )}
        <div className="agri-dash-welcome">
          <div className="agri-dash-welcome-row">
            <h1 className="agri-dash-greeting">
              {greetingFor(new Date())}, {user?.name ?? "Admin"}
            </h1>
            <BarangayFilter barangays={barangays} value={barangay} onChange={setBarangay} />
          </div>
          {chips.length > 0 && (
            <div className="agri-dash-chips">
              {chips.map((c) => (
                <Link key={c.to} to={c.to} className="agri-dash-chip">
                  <span className="agri-dash-chip-dot" style={{ background: c.dot }} aria-hidden="true" />
                  {c.label}
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="agri-dash-row agri-dash-row-top">
          {/* Distribution overview chart */}
          <div className="agri-card agri-dash-card agri-dash-chart">
            <div className="agri-panel-header">
              <div style={{ fontWeight: 700 }}>Distribution Overview</div>
              <div className="agri-muted agri-dash-trend-head" style={{ fontSize: "0.8rem" }}>
                {trendOptions.length > 1 ? (
                  <select className="form-select form-select-sm agri-dash-trend-select" value={trendChoice?.key ?? ""} onChange={(e) => setTrendKey(e.target.value)} aria-label="Commodity shown in the chart">
                    {trendOptions.map((t) => <option key={t.key} value={t.key}>{t.name} ({t.unit})</option>)}
                  </select>
                ) : (
                  <span>{trendChoice ? `${trendChoice.name} (${trendChoice.unit})` : "Quantity distributed"}</span>
                )}
                <span>{trendYear}</span>
              </div>
            </div>
            {/* The inner wrapper is absolutely positioned so the plot's size
                comes only from the card, letting the chart shrink as well as
                grow when the window resizes. */}
            <div className="agri-dash-chart-plot">
              <div className="agri-dash-chart-inner">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={distributionTrend} margin={{ top: 4, right: 4, bottom: 0, left: -8 }}>
                    <CartesianGrid vertical={false} stroke="var(--agri-border)" />
                    <XAxis dataKey="month" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                    <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [trendUnit ? formatQuantity(v, trendUnit) : v.toLocaleString(), "Quantity"]} />
                    <Bar dataKey="quantity" fill="var(--agri-primary)" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Proof of planting: submission donut + legend, with the (Active/Inactive) farmer stats beside it */}
          <div className="agri-card agri-dash-card agri-dash-validation">
            <div className="agri-panel-header">
              <div style={{ fontWeight: 700 }}>Proof of Planting</div>
              <div className="agri-muted" style={{ fontSize: "0.8rem" }}>{plural(subStats.total, "submission", "submissions")}</div>
            </div>
            <div className="agri-dash-validation-body">
              <div className="agri-dash-donut-col">
                <div className="agri-dash-donut">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={donutData}
                        dataKey="value"
                        innerRadius="66%"
                        outerRadius="96%"
                        paddingAngle={2}
                        stroke="none"
                      >
                        {donutData.map((d) => (
                          <Cell key={d.name} fill={d.color} />
                        ))}
                      </Pie>
                      {subStats.total > 0 && <Tooltip contentStyle={TOOLTIP_STYLE} />}
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="agri-dash-donut-center">
                    <div className="agri-dash-donut-pct">{pct(subStats.approved)}%</div>
                    <div className="agri-muted agri-dash-donut-caption">Approved</div>
                  </div>
                </div>
                <div className="agri-dash-legend">
                  {SUBMISSION_SEGMENTS.map((seg) => (
                    <LegendItem key={seg.key} color={seg.color} label={seg.label} count={subStats[seg.key]} pct={pct(subStats[seg.key])} />
                  ))}
                </div>
              </div>

              <div className="agri-dash-stats">
                <MiniStat icon={Users} color="green" label="Total Farmers" value={stats.total.toLocaleString()} sub="All registered" />
                <MiniStat icon={UserCheck} color="blue" label="Active Farmers" value={stats.active.toLocaleString()} sub="Currently active" />
                <MiniStat icon={UserX} color="red" label="Inactive Farmers" value={stats.inactive.toLocaleString()} sub="Inactive accounts" />
                <MiniStat icon={Truck} color="purple" label="Total Distributions" value={distributions.length.toLocaleString()} sub="All time" />
              </div>
            </div>
            <SexSplit female={female} male={male} />
          </div>
        </div>

        <div className="agri-dash-row agri-dash-row-bottom">
          {/* Recent distributions */}
          <div className="agri-card agri-dash-card agri-dash-recent">
            <div className="agri-panel-header">
              <div style={{ fontWeight: 700 }}>Recent Distributions</div>
              <button className="btn btn-link p-0" style={{ fontSize: "0.78rem" }} onClick={() => navigate("/distributions")}>
                View all
              </button>
            </div>
            <div className="agri-dash-list" ref={recentListRef}>
              {recent.map((d) => {
                const primaryItem = d.items[0];
                const shortName = primaryItem.name.replace(/\s*\(.*\)$/, "");
                return (
                  <div key={d.id} className="agri-dash-list-row agri-row-link" role="link" tabIndex={0} title="Open this distribution"
                    onClick={() => navigate(`/distributions/${d.id}`)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), navigate(`/distributions/${d.id}`))}>
                    <div style={{ minWidth: 0 }}>
                      <div className="agri-dash-list-title">{shortName}</div>
                      <div className="agri-muted agri-dash-list-sub">
                        {formatItemsTotal(d.items)} · {formatDate(d.date)}
                      </div>
                    </div>
                    <span className="agri-pill green">{d.beneficiaries} Farmers</span>
                  </div>
                );
              })}
              {distributions.length === 0 && <div className="agri-dash-empty agri-muted">No distributions recorded yet.</div>}
            </div>
          </div>

          {/* Top commodities */}
          <div className="agri-card agri-dash-card agri-dash-commodities">
            <div className="agri-panel-header">
              <div style={{ fontWeight: 700 }}>Top Commodities</div>
            </div>
            <div className="agri-dash-commodity-list" ref={commodityListRef}>
              {topCommodities.map((c) => (
                <div key={c.key ?? c.name} className="agri-dash-commodity">
                  <div>
                    <div className="agri-dash-commodity-label">
                      <span>{c.name}{multiUnit.has(c.name) ? ` (${c.unit})` : ""}</span>
                      <span className="agri-muted">{formatQuantity(c.value, c.unit)}</span>
                    </div>
                    <div className="agri-dash-commodity-track">
                      <div className="agri-dash-commodity-bar" style={{ width: `${(c.value / maxCommodity) * 100}%` }} />
                    </div>
                  </div>
                </div>
              ))}
              {rankedCommodities.length === 0 && <div className="agri-dash-empty agri-muted">No distributions recorded yet.</div>}
            </div>
            <div className="agri-muted agri-dash-card-note">
              {commodities.length} commodities available for distribution
            </div>
          </div>

          {/* Quick actions */}
          <div className="agri-card agri-dash-card agri-dash-actions">
            <div className="agri-panel-header">
              <div style={{ fontWeight: 700 }}>Quick Actions</div>
            </div>
            <div className={`agri-dash-tiles${isMAO ? "" : " two"}`}>
              {isMAO ? (
                <>
                  <QuickAction icon={ShieldCheck} color="green" label="Review Proof of Planting" onClick={() => navigate("/validation")} />
                  <QuickAction icon={FilePlus} color="blue" label="Generate Report" onClick={() => navigate("/reports")} />
                  <QuickAction icon={UserPlus} color="purple" label="Add Farmer" onClick={() => navigate("/farmers?new=1")} />
                  <QuickAction icon={ClipboardList} color="orange" label="Record Distribution" onClick={() => navigate("/distributions?new=1")} />
                  <QuickAction icon={Megaphone} color="teal" label="Post Announcement" onClick={() => setShowAnnouncement(true)} />
                  <QuickAction icon={Newspaper} color="red" label="View Announcements" onClick={() => navigate("/announcements")} />
                </>
              ) : (
                <>
                  <QuickAction icon={Users} color="blue" label="View Farmers" onClick={() => navigate("/farmers")} />
                  <QuickAction icon={Eye} color="orange" label="View Distributions" onClick={() => navigate("/distributions")} />
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {showAnnouncement && (
        <AnnouncementModal
          onClose={() => setShowAnnouncement(false)}
          onSaved={() => {
            setShowAnnouncement(false);
            setToast({ tone: "success", message: "Posted." });
          }}
        />
      )}
      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </>
  );
}

function LegendItem({ color, label, count, pct }) {
  return (
    <div className="agri-dash-legend-item">
      <span className="agri-dash-legend-dot" style={{ background: color }} />
      <span>{label}</span>
      <strong>{count.toLocaleString()}</strong>
      <span className="agri-muted">({pct}%)</span>
    </div>
  );
}

function QuickAction({ icon: Icon, color, label, onClick }) {
  return (
    <button type="button" onClick={onClick} className="agri-dash-tile">
      <span className={`agri-dash-tile-icon ${color}`} aria-hidden="true">
        <Icon size={18} />
      </span>
      {label}
    </button>
  );
}
