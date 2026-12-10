import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
// Labangan, Zamboanga del Sur: where the map starts when nothing better is known.
export const LABANGAN = { lat: 7.865, lng: 123.517 };

// A farm's lot on an OpenStreetMap map: the saved pin (green) and, while
// the MAO Admin is placing it, the new pin (orange). `onPick(lat, lng)`
// makes the map clickable. `center`: where to look when there's no pin yet
// (the barangay's center, else Labangan).
export default function FarmMap({ point, pending = null, center = null, onPick = null, label = "Farm location map" }) {
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const pick = useRef(onPick);
  pick.current = onPick;

  // The map itself, once.
  useEffect(() => {
    if (!el.current) return undefined;
    const start = point ?? center ?? LABANGAN;
    const m = L.map(el.current, { scrollWheelZoom: false }).setView([start.lat, start.lng], point ? 16 : center ? 15 : 13);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(m);
    m.on("click", (e) => pick.current?.(Math.round(e.latlng.lat * 1e6) / 1e6, Math.round(e.latlng.lng * 1e6) / 1e6));
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The pins.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    layer.current.clearLayers();
    const green = css("--agri-primary", "#2f9e44");
    const orange = css("--agri-orange", "#f08c00");
    if (point) L.circleMarker([point.lat, point.lng], { radius: 8, color: "#fff", weight: 2, fillColor: green, fillOpacity: 1 }).bindTooltip("Saved location").addTo(layer.current);
    if (pending) {
      L.circleMarker([pending.lat, pending.lng], { radius: 9, color: "#fff", weight: 2, fillColor: orange, fillOpacity: 1 }).bindTooltip("New location (not saved)").addTo(layer.current);
      m.panTo([pending.lat, pending.lng]);
    }
    el.current.style.cursor = pick.current ? "crosshair" : "";
  }, [point?.lat, point?.lng, pending?.lat, pending?.lng, onPick]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={el} className="agri-farm-map" role="img" aria-label={label} />;
}
