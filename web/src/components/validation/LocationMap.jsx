import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

// A proof of planting's point (red) with the set distance drawn around it,
// and the nearby farms / submissions it was matched with (blue), on an
// OpenStreetMap map. `others`: [{ lat, lng, label }].
export default function LocationMap({ point, others = [], radiusM = 50, className = "", label = "Map" }) {
  const el = useRef(null);
  const key = JSON.stringify([point, others, radiusM]);

  useEffect(() => {
    if (!el.current) return undefined;
    const red = css("--agri-red", "#c0392b");
    const blue = css("--agri-blue", "#1d6fd1");
    const map = L.map(el.current, { scrollWheelZoom: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);
    const here = L.latLng(point.lat, point.lng);
    L.circle(here, { radius: radiusM, color: red, weight: 1.5, dashArray: "4 4", fillColor: red, fillOpacity: 0.08 }).addTo(map);
    for (const o of others) {
      L.circleMarker([o.lat, o.lng], { radius: 7, color: "#fff", weight: 2, fillColor: blue, fillOpacity: 1 }).bindTooltip(o.label).addTo(map);
    }
    L.circleMarker(here, { radius: 8, color: "#fff", weight: 2, fillColor: red, fillOpacity: 1 }).bindTooltip("This submission").addTo(map);
    const bounds = here.toBounds(radiusM * 2.4);
    for (const o of others) bounds.extend([o.lat, o.lng]);
    map.fitBounds(bounds, { padding: [16, 16], maxZoom: 19 });
    return () => map.remove();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={el} className={`agri-location-map ${className}`} role="img" aria-label={label} />;
}
