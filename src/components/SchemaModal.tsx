import React from "react";
import { ArrowDown, BookOpen, X } from "lucide-react";
import { SCHEMA_VERSION } from "../engine/types";

interface SchemaModalProps {
  open: boolean;
  onClose: () => void;
}

const PIPELINE_STEPS = [
  {
    step: "01",
    name: "mesh",
    title: "Voronoi / Delaunay Graph",
    desc: "10k–18k jittered cells via Delaunator + guard ring, Sutherland-Hodgman clipped polygons, shared vertex pool, neighbor adjacency, edge lengths (km), and O(1) spatial lookup grid.",
  },
  {
    step: "02",
    name: "geophysics",
    title: "Tectonics, Craters & Hydrology",
    desc: "Cylindrical 3D simplex fBm + drifting tectonic plates + procedural impact craters (or imported grayscale heightmap). Flood-fill oceans, inland lakes, slope, Priority-Flood drainage, branching rivers, and named landmasses.",
  },
  {
    step: "03",
    name: "environment",
    title: "Climate, Atmosphere & Hazards",
    desc: "Latitude or tidal-lock substellar insolation, elevation lapse rate, Hadley moisture bands, localized exoplanet terraforming zones, wet-bulb heat exclusion, radiation belts, toxic & tectonic hazards, and 41-biome catalog.",
  },
  {
    step: "04",
    name: "resources",
    title: "Strategic Yields & Launch Score",
    desc: "Continuous fields for Water/Ice, Rare Earths, Geothermal, Solar Yield, Helium-3, and equatorial Orbital Launch Efficiency, plus curated spatially-separated deposit nodes.",
  },
  {
    step: "05",
    name: "settlements & factions",
    title: "Data-Driven Placement & Dijkstra Borders",
    desc: "8 settlement tiers scored strictly from geography & resources. Polities expand via weighted Dijkstra flood-fill (terrain, slope, hazard, ocean & archetype costs). Adjacent urban hubs merge into Megaregion Sprawl corridors.",
  },
  {
    step: "06",
    name: "networks",
    title: "A* Transit & Mega-Seawalls",
    desc: "Transit Tech Matrix: route built-in or custom technologies over land, liquid, air, orbital arcs or instant links. Real-time sea-level rise (+0–70m) erects Mega-Seawall segments around vulnerable high-value coastal polders.",
  },
];

export const SchemaModal: React.FC<SchemaModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="tactical-panel rounded-lg w-full max-w-2xl max-h-[84vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-700/50 flex items-center justify-between bg-slate-900/60">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#56b4c9]" />
            <h2 className="text-sm font-semibold text-white">
              WorldState Data Schema &amp; Pipeline
            </h2>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
              v{SCHEMA_VERSION}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto tactical-scroll p-5 space-y-4 text-xs text-slate-300 leading-relaxed">
          <p>
            <strong className="text-white">MERIDIAN</strong> is a deterministic,
            local-first planetary engine. Every simulation module reads from and
            writes to a single canonical{" "}
            <code className="font-mono text-[#7cd1e0]">WorldState</code> object
            backed by typed arrays (
            <code className="font-mono">Float32Array</code>,{" "}
            <code className="font-mono">Uint8Array</code>,{" "}
            <code className="font-mono">Int32Array</code>). The Canvas 2D
            renderer and all exporters are pure projections of that state. Full
            documentation lives in{" "}
            <code className="font-mono text-slate-200">DATA_SCHEMA.md</code>.
          </p>

          <div className="space-y-1.5">
            {PIPELINE_STEPS.map((s, idx) => (
              <React.Fragment key={s.step}>
                <div className="rounded-md bg-slate-900/60 border border-slate-800 px-3.5 py-2.5 flex gap-3">
                  <div className="font-mono text-[11px] font-semibold text-[#56b4c9] shrink-0 pt-0.5">
                    {s.step}
                  </div>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-semibold text-slate-100">
                        {s.title}
                      </span>
                      <code className="font-mono text-[10px] text-slate-400">
                        WorldState.{s.name}
                      </code>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {s.desc}
                    </p>
                  </div>
                </div>
                {idx < PIPELINE_STEPS.length - 1 && (
                  <div className="flex justify-center text-slate-700">
                    <ArrowDown className="w-3 h-3" />
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>

          <div className="rounded-md bg-slate-900/60 border border-slate-800 px-3.5 py-2.5 space-y-1.5">
            <div className="font-semibold text-slate-100">
              Planet &amp; Region Scope
            </div>
            <p className="text-[11px] text-slate-400">
              <code className="font-mono">meta.scope</code>,{" "}
              <code className="font-mono">meta.regionBounds</code> and{" "}
              <code className="font-mono">mesh.regional</code> let one crop of a
              continent be saved, edited and reloaded on its own. Inherited
              cities keep their parent ids; local towns start above{" "}
              <code className="font-mono">parentSettlementCount</code>. Surface
              exits end on the crop frame, jump links leave from their city, and
              links with no passable corridor stay in the JSON as{" "}
              <code className="font-mono">disrupted</code> rather than being
              silently deleted.
            </p>
          </div>

          <div className="rounded-md bg-slate-950/70 border border-slate-800 p-3.5 space-y-1.5">
            <div className="font-semibold text-slate-100 text-xs">
              Downstream City Generator Contract (<code>city_context.json</code>
              )
            </div>
            <p className="text-[11px] text-slate-400">
              Click any settlement on the map to inspect and export a
              self-contained JSON payload containing settlement identity, tier,
              faction, tags, elevation &amp; sea-level delta (including
              seawall-protected below-sea-level status), biome/atmosphere/hazard
              scores, exact{" "}
              <strong className="text-slate-200">
                0°–360° compass bearings
              </strong>{" "}
              (nearest coastline, uphill gradient, incoming/outgoing rivers, and
              directional transit lines; portal bearings are null), plus an
              8-sector cardinal neighbor land-use summary.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
