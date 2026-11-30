import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Printer, X } from "lucide-react";
import maoSeal from "../../assets/mao-seal-print.png";
import "./print.css";
import { buildPage, planPages } from "./paginate.js";

const SEAL_LOAD_TIMEOUT_MS = 3000;
const MM = 96 / 25.4; // CSS px per millimetre

// One neutral page size that fits on both A4 (210 × 297 mm) and Letter
// (215.9 × 279.4 mm): the narrower width and the shorter height. The paper
// itself is chosen in the browser's print dialog (no fixed @page size), so
// the printed pages come out right on either. The margins are the printed
// page margins, kept inside each sheet (the browser's own page margin is 0,
// so it prints no header/footer).
const PAGE = { width: 210, height: 279.4 };
const MARGIN = { top: 18, bottom: 18, left: 18, right: 18 };

// The chosen orientation, for a report to size its table columns.
const Orientation = createContext("portrait");
export const usePrintOrientation = () => useContext(Orientation);
// <colgroup> widths (in %) for each orientation.
export function Cols({ portrait, landscape }) {
  const widths = useContext(Orientation) === "landscape" ? landscape ?? portrait : portrait;
  return (
    <colgroup>
      {widths.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
    </colgroup>
  );
}

// Shared shell for every printable page (Distribution Report, Reports page
// reports): a toolbar (Back/Close, Print / Save as PDF) above a
// document viewer that shows each printed page as its own white sheet,
// exactly where it will break when printed. Nothing prints automatically —
// the print dialog opens only from "Print / Save as PDF".
//
// Every page repeats the header (seal, the four institutional lines, the
// green rule); the report title appears once, on page 1. There is no page
// footer. `backTo`: where Back goes when the page wasn't opened in its own
// tab. `landscape`: the default orientation (wide tables); the toolbar's
// Portrait | Landscape switch changes it, remembered per report
// (`orientationKey`) in this browser.
// barangayLine: "Barangay Langapod" or "ALL BARANGAYS" under the office.
export default function PrintLayout({ title, subtitle, backTo = "/", landscape = false, orientationKey, barangayLine = "", children }) {
  const storageKey = `agri-print-orientation:${orientationKey ?? title}`;
  const [orientation, setOrientation] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === "portrait" || saved === "landscape") return saved;
    } catch {
      // No storage (private window): the default.
    }
    return landscape ? "landscape" : "portrait";
  });
  const choose = (o) => {
    setOrientation(o);
    try {
      localStorage.setItem(storageKey, o);
    } catch {
      // Not remembered; still applied.
    }
  };
  const paper = orientation === "landscape" ? { width: PAGE.height, height: PAGE.width } : PAGE;
  const [pageCount, setPageCount] = useState(0);
  const [scale, setScale] = useState(1);
  const measureRef = useRef(null);
  const sheetsRef = useRef(null);
  const viewerRef = useRef(null);
  const plansRef = useRef([]);

  const sheetWidth = paper.width * MM;
  const contentWidth = (paper.width - MARGIN.left - MARGIN.right) * MM;
  const contentHeight = (paper.height - MARGIN.top - MARGIN.bottom) * MM;

  // Lay the report out once (hidden) at the page width and cut it into
  // pages. Runs again when the report changes.
  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!root) return;
    const header = root.querySelector("[data-pr-header]");
    const flow = root.querySelector("[data-pr-flow]");
    // A hyphen inside a word ("Sang-an", "46-0-0", "Mag-aso") is a line-break
    // point for the browser: in table cells it becomes a non-breaking hyphen,
    // so words never split there.
    const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest("td, th") && /\w-\w/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) n.nodeValue = n.nodeValue.replace(/(\w)-(?=\w)/g, "$1\u2011");
    const headerHeight = flow.getBoundingClientRect().top - header.getBoundingClientRect().top;
    plansRef.current = planPages(flow, contentHeight - headerHeight);
    setPageCount(plansRef.current.length);
  }, [orientation, contentHeight, contentWidth, title, subtitle, children]);

  // Fill each sheet with its page.
  useLayoutEffect(() => {
    const root = measureRef.current;
    const sheets = sheetsRef.current;
    if (!root || !sheets) return;
    const header = root.querySelector("[data-pr-header]");
    const flow = root.querySelector("[data-pr-flow]");
    [...sheets.querySelectorAll("[data-pr-sheet-body]")].forEach((body, i) => {
      const atoms = plansRef.current[i] ?? [];
      const head = body.previousElementSibling;
      head.replaceChildren(header.cloneNode(true));
      buildPage(body, flow, atoms);
    });
  }, [pageCount, orientation, title, subtitle, children]);

  // Narrow windows: shrink the sheets to fit (screen only; print is 1:1).
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return undefined;
    const fit = () => setScale(Math.min(1, (viewer.clientWidth - 32) / sheetWidth));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(viewer);
    return () => observer.disconnect();
  }, [sheetWidth]);

  // Printing waits for the seal to be decoded so it can't come out blank (a
  // timeout keeps a broken image from blocking print forever).
  useEffect(() => {
    const originalPrint = window.print;
    const sealReady = new Promise((resolve) => {
      const img = new Image();
      img.src = maoSeal;
      img.decode().then(resolve, resolve);
      setTimeout(resolve, SEAL_LOAD_TIMEOUT_MS);
    });
    window.print = () => {
      sealReady.then(() => originalPrint.call(window));
    };
    return () => {
      window.print = originalPrint;
    };
  }, []);

  // Opened in its own tab: Close it. Otherwise: Back.
  const ownTab = typeof window !== "undefined" && window.history.length <= 1;
  const leave = useCallback(() => {
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    window.close();
    // A tab the browser won't let a page close: go back into the app.
    setTimeout(() => window.location.assign(backTo), 250);
  }, [backTo]);

  return (
    <div className={`pr-app pr-${orientation}`}>
      {/* Only the orientation: the paper size comes from the print dialog. */}
      <style>{`@page { size: ${orientation}; margin: 0; }`}</style>

      <header className="pr-toolbar" aria-label="Print preview">
        <button type="button" className="btn btn-outline-secondary pr-toolbar-btn" onClick={leave}>
          {ownTab ? <X size={15} /> : <ArrowLeft size={15} />} {ownTab ? "Close" : "Back"}
        </button>
        <div className="pr-toolbar-title" title={title}>
          {title}
          <span className="pr-toolbar-pages">{pageCount ? ` · ${pageCount} ${pageCount === 1 ? "page" : "pages"}` : ""}</span>
        </div>
        <div className="pr-orient" role="radiogroup" aria-label="Page orientation">
          {["portrait", "landscape"].map((o) => (
            <button key={o} type="button" role="radio" aria-checked={orientation === o} className={orientation === o ? "on" : ""} onClick={() => choose(o)}>
              {o === "portrait" ? "Portrait" : "Landscape"}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-agri-primary pr-toolbar-btn" onClick={() => window.print()} disabled={!pageCount}>
          <Printer size={15} /> Print / Save as PDF
        </button>
      </header>

      <main className="pr-viewer" ref={viewerRef}>
        {!pageCount && <div className="pr-preparing">Preparing pages…</div>}
        <div className="pr-sheets" ref={sheetsRef} style={{ zoom: scale }}>
          {Array.from({ length: pageCount }, (_, i) => (
            <article
              key={`${orientation}-${i}`}
              className="pr-sheet"
              aria-label={`Page ${i + 1} of ${pageCount}`}
              style={{
                width: `${paper.width}mm`,
                height: `${paper.height}mm`,
                padding: `${MARGIN.top}mm ${MARGIN.right}mm ${MARGIN.bottom}mm ${MARGIN.left}mm`,
              }}
            >
              <div data-pr-sheet-head />
              <div data-pr-sheet-body />
            </article>
          ))}
        </div>
      </main>

      {/* The report laid out once at the paper's content width, hidden: the
          source the pages are measured and copied from. */}
      <div className="pr-measure" ref={measureRef} style={{ width: `${contentWidth}px` }} aria-hidden="true">
        <div data-pr-header>
          <div className="pr-header">
            <img src={maoSeal} alt="Department of Agriculture seal" className="pr-seal" />
            <div className="pr-header-text">
              <div className="pr-header-line">Republic of the Philippines</div>
              <div className="pr-header-line">Municipality of Labangan, Zamboanga del Sur</div>
              <div className="pr-header-office">MUNICIPAL AGRICULTURE OFFICE</div>
              {barangayLine && <div className="pr-header-line">{barangayLine}</div>}
            </div>
          </div>
          <hr className="pr-rule" />
        </div>
        <div data-pr-flow className="pr-flow">
          <div className="pr-title-block">
            <div className="pr-title">{title}</div>
            {subtitle && <div className="pr-subtitle">{subtitle}</div>}
          </div>
          <Orientation.Provider value={orientation}>{children}</Orientation.Provider>
        </div>
      </div>
    </div>
  );
}

export function KV({ label, value }) {
  return (
    <div className="pr-kv-row">
      <div className="pr-kv-label">{label}</div>
      <div className="pr-kv-value">{value ?? <EmptyValue />}</div>
    </div>
  );
}

export function EmptyValue() {
  return <span className="pr-empty">—</span>;
}

// The report's only signature block, at the very end (it moves to the next
// page whole if it doesn't fit under the last row).
export function Signatures() {
  return (
    <div className="pr-signatures">
      <SignatureCol label="Prepared by" role="Administrative Staff" />
      <SignatureCol label="Checked by" role="Agricultural Extension Worker" />
      <SignatureCol label="Approved by" role="Municipal Agriculture Officer" />
    </div>
  );
}

function SignatureCol({ label, role }) {
  return (
    <div className="pr-sig-col">
      <div className="pr-kv-label" style={{ marginBottom: 6 }}>{label}</div>
      <div className="pr-sig-space" />
      <div className="pr-sig-line" />
      <div className="pr-sig-name">&nbsp;</div>
      <div className="pr-sig-role">{role}</div>
    </div>
  );
}
