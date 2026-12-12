import { cityById } from "../engine/types";
import { useState } from "react";
import {
  MousePointer2,
  Mountain,
  Flag,
  Building2,
  Waypoints,
  Undo2,
  Redo2,
  Pencil,
  Trash2,
} from "lucide-react";
import { SETTLEMENT_TIER_META } from "../engine/catalogs";
import { DETAIL_TIERS } from "../engine/types";
import { brushes, modes, Tools } from "../engine/editor/brushes";
import { Command, EditorStore } from "../engine/editor/editorStore";
import * as edit from "../engine/editor/commands";
import type {
  FactionArchetype,
  FactionStance,
  SettlementTier,
  WorldState,
} from "../engine/types";
import { TransitMatrix } from "./TransitMatrix";

export type EditorProps = {
  world: WorldState;
  commit: (command: Command) => void;
};
type Controls = EditorProps & {
  tools: Tools;
  change: (patch: Partial<Tools>) => void;
};
// A crop inherits its parent's major cities but only generates local detail
// tiers; offering a new megacity there would misrepresent the planet.
const allTiers = Object.keys(SETTLEMENT_TIER_META) as SettlementTier[];
const tiersOf = (world: WorldState) =>
  world.meta.scope === "region"
    ? allTiers.filter((t) => (DETAIL_TIERS as readonly string[]).includes(t))
    : allTiers;
const archetypes: FactionArchetype[] = [
  "Nation-State",
  "Megacorp Zone",
  "Autonomous AI Sector",
  "Free Trade Enclave",
  "Unclaimed Wasteland",
];
const stances: FactionStance[] = [
  "Expansionist",
  "Mercantile",
  "Isolationist",
  "Technocratic",
  "Cooperative",
];
const icons = [MousePointer2, Mountain, Flag, Building2, Waypoints];

export function ModeBar({
  mode,
  select,
  history,
  replay,
}: {
  mode: Tools["mode"];
  select: (mode: Tools["mode"]) => void;
  history: EditorStore;
  replay: (redo: boolean) => void;
}) {
  return (
    <nav
      aria-label="Editor modes"
      className="fixed z-30 top-14 left-1/2 -translate-x-1/2 tactical-panel flex items-center rounded-lg p-1 gap-1 text-[11px] font-medium text-slate-300"
    >
      {modes.map((m, i) => {
        const Icon = icons[i];
        return (
          <button
            key={m}
            aria-label={`${m} mode`}
            aria-pressed={mode === m}
            title={m}
            onClick={() => select(m)}
            className="flex items-center gap-1.5 rounded px-2.5 py-1.5 hover:bg-slate-700/50 aria-pressed:bg-[#68c5d6] aria-pressed:text-[#071820] cursor-pointer"
          >
            <Icon size={14} />
            <span className={mode === m ? "" : "hidden sm:inline"}>{m}</span>
          </button>
        );
      })}
      <span className="h-4 w-px bg-slate-700 mx-1" />
      {[false, true].map((redo) => {
        const Icon = redo ? Redo2 : Undo2;
        return (
          <button
            key={String(redo)}
            title={redo ? "Redo (Ctrl+Y)" : "Undo (Ctrl+Z)"}
            aria-label={redo ? "Redo" : "Undo"}
            disabled={redo ? !history.canRedo : !history.canUndo}
            onClick={() => replay(redo)}
            className="p-1.5 disabled:opacity-30 hover:text-white cursor-pointer"
          >
            <Icon size={15} />
          </button>
        );
      })}
    </nav>
  );
}

const text = (data: FormData, name: string) =>
  String(data.get(name) ?? "").trim();
function Field({
  label,
  name,
  value = "",
  type = "text",
  min,
  max,
}: {
  label: string;
  name: string;
  value?: string | number;
  type?: string;
  min?: number;
  max?: number;
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type}
        required={name !== "tags" && name !== "doctrine"}
        pattern={
          type === "text" && name !== "tags" && name !== "doctrine"
            ? ".*\\S.*"
            : undefined
        }
        defaultValue={value}
        min={min}
        max={max}
      />
    </label>
  );
}
function Lore({ value }: { value?: string }) {
  return (
    <label>
      Lore / Notes
      <textarea rows={3} name="lore" defaultValue={value} />
    </label>
  );
}
function Choice({
  name,
  label,
  items,
  value,
}: {
  name: string;
  label: string;
  items: string[];
  value?: string;
}) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={value}>
        {items.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
    </label>
  );
}
function Save({ label = "Save changes" }: { label?: string }) {
  return (
    <button className="save" type="submit">
      {label}
    </button>
  );
}

export function WorldFields({ world, commit }: EditorProps) {
  return (
    <details className="author">
      <summary>
        <Pencil size={12} /> Edit world name &amp; epoch
      </summary>
      <form
        key={JSON.stringify([world.meta.name, world.meta.year])}
        onSubmit={(e) => {
          e.preventDefault();
          const d = new FormData(e.currentTarget);
          commit(edit.editMeta(world, text(d, "name"), Number(d.get("year"))));
          e.currentTarget.closest("details")!.open = false;
        }}
      >
        <Field name="name" label="World name" value={world.meta.name} />
        <Field
          name="year"
          label="Epoch year"
          type="number"
          value={world.meta.year}
        />
        <Save />
      </form>
    </details>
  );
}

function FactionFields({
  world,
  id,
  commit,
  done,
}: EditorProps & { id: number; done: () => void }) {
  const f = world.factions.list[id];
  return (
    <form
      key={JSON.stringify([
        id,
        f?.name,
        f?.shortCode,
        f?.archetype,
        f?.color,
        f?.stance,
        f?.lore,
        f?.doctrine,
      ])}
      onSubmit={(e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget);
        commit(
          edit.saveFaction(world, id, {
            name: text(d, "name"),
            shortCode: text(d, "code"),
            archetype: text(d, "archetype") as FactionArchetype,
            color: text(d, "color"),
            stance: text(d, "stance") as FactionStance,
            doctrine: text(d, "doctrine"),
            lore: text(d, "lore"),
          }),
        );
        done();
      }}
    >
      <Field name="name" label="Faction name" value={f?.name} />
      <div className="grid grid-cols-2 gap-2">
        <Field name="code" label="Short code" value={f?.shortCode} />
        <Field
          type="color"
          name="color"
          label="Color"
          value={f?.color ?? "#67c6dc"}
        />
      </div>
      <Choice
        label="Archetype"
        name="archetype"
        items={archetypes}
        value={f?.archetype}
      />
      <Choice label="Stance" name="stance" items={stances} value={f?.stance} />
      <Field name="doctrine" label="Doctrine" value={f?.doctrine} />
      <Lore value={f?.lore} />
      <Save label={f ? "Save faction" : "Create faction"} />
    </form>
  );
}

export function EntityFields({
  world,
  commit,
  cell,
  city,
}: EditorProps & { cell: number; city?: number }) {
  const s = city === undefined ? null : cityById(world.settlements, city)!;
  const f =
    world.factions.list[s?.factionId ?? world.factions.cellFaction[cell]];
  const m = world.mesh.landmasses[world.mesh.landmassId[cell]];
  const [open, set] = useState("");
  const [error, setError] = useState("");
  const close = () => set("");
  return (
    <div className="author space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {[
          ...(s ? ["Settlement"] : []),
          ...(f ? ["Faction"] : []),
          "Region",
        ].map((k) => (
          <button
            key={k}
            className="chip"
            aria-label={`Edit ${k}`}
            aria-pressed={open === k}
            onClick={() => {
              setError("");
              set(open === k ? "" : k);
            }}
          >
            <Pencil size={11} />
            {k}
          </button>
        ))}
      </div>
      {open === "Settlement" && s && (
        <form
          key={JSON.stringify([
            s.name,
            s.tier,
            s.population,
            s.techLevel,
            s.primaryEconomy,
            s.customTags,
            s.lore,
          ])}
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            const tier = text(d, "tier") as SettlementTier;
            try {
              commit(
                edit.editSettlement(world, s.id, {
                  name: text(d, "name"),
                  tier,
                  population: Number(d.get("pop")),
                  techLevel: Number(d.get("tech")),
                  primaryEconomy: text(d, "economy"),
                  customTags: text(d, "tags")
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean),
                  lore: text(d, "lore"),
                }),
              );
              close();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <Field name="name" label="Settlement name" value={s.name} />
          <Choice
            name="tier"
            label="Tier"
            items={tiersOf(world)}
            value={s.tier}
          />
          <div className="grid grid-cols-2 gap-2">
            <Field
              label="Population"
              name="pop"
              type="number"
              min={0}
              max={Number.MAX_SAFE_INTEGER}
              value={s.population}
            />
            <Field
              label="Tech level"
              name="tech"
              type="number"
              min={1}
              max={10}
              value={s.techLevel}
            />
          </div>
          <Field
            label="Primary economy"
            name="economy"
            value={s.primaryEconomy}
          />
          <Field
            label="Custom tags · comma separated"
            name="tags"
            value={s.customTags.join(", ")}
          />
          <Lore value={s.lore} />
          {error && <span className="text-rose-300">{error}</span>}
          <Save />
        </form>
      )}
      {open === "Faction" && f && (
        <FactionFields world={world} commit={commit} id={f.id} done={close} />
      )}
      {open === "Region" && m && (
        <form
          key={JSON.stringify([m.name, m.lore])}
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            commit(
              edit.editLandmass(world, m.id, text(d, "name"), text(d, "lore")),
            );
            close();
          }}
        >
          <Field name="name" label={`${m.kind} name`} value={m.name} />
          <Lore value={m.lore} />
          <Save />
        </form>
      )}
      {!open && s?.lore && (
        <p className="text-slate-300 whitespace-pre-wrap break-words">
          {s.lore}
        </p>
      )}
      {s?.connectedRouteIds
        .map((id) => world.networks.routes[id])
        .filter((r) => r.disrupted)
        .map((r) => (
          <button
            key={r.id}
            className="chip"
            onClick={() => commit(edit.deleteRoute(world, r.id))}
          >
            <Trash2 size={11} /> Remove disrupted {r.name}
          </button>
        ))}
    </div>
  );
}

function Politics({ world, commit, tools: t, change }: Controls) {
  const [form, set] = useState<"new" | "edit" | null>(null);
  const f = world.factions.list[t.faction];
  return (
    <>
      <label>
        Territory
        <select
          value={t.faction}
          onChange={(e) => {
            set(null);
            change({ faction: +e.target.value });
          }}
        >
          <option value={-1}>Erase · Unclaimed Wasteland</option>
          {world.factions.list.map((f) => (
            <option key={f.id} value={f.id}>
              {f.shortCode} · {f.name}
            </option>
          ))}
        </select>
      </label>
      {f && (
        <div className="flex items-center gap-2 font-mono">
          <span
            className="w-3 h-3 rounded-sm"
            style={{ background: f.color }}
          />
          {f.territoryCells.length} cells · {f.population.toLocaleString()}{" "}
          people
        </div>
      )}
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={!t.landOnly}
          onChange={() => change({ landOnly: !t.landOnly })}
        />
        Include coastal waters
      </label>
      <div className="flex gap-1.5">
        <button
          className="chip"
          onClick={() => set(form === "new" ? null : "new")}
        >
          + New Faction
        </button>
        {f && (
          <>
            <button
              className="chip"
              onClick={() => set(form === "edit" ? null : "edit")}
            >
              Edit
            </button>
            <button
              className="chip text-rose-300"
              onClick={() => {
                commit(edit.deleteFaction(world, f.id));
                set(null);
                change({ faction: -1 });
              }}
            >
              Delete
            </button>
          </>
        )}
      </div>
      {form && (form === "new" || f) && (
        <FactionFields
          world={world}
          commit={commit}
          id={form === "new" ? world.factions.list.length : f.id}
          done={() => {
            if (form === "new")
              change({ faction: world.factions.list.length - 1 });
            set(null);
          }}
        />
      )}
    </>
  );
}
export function ToolPanel(props: Controls) {
  const { tools: t, change, world, commit } = props;
  const active = world.networks.transitTechs.filter((t) => t.enabled);
  const start = t.from === null ? null : cityById(world.settlements, t.from)!;
  return (
    <aside className="author fixed top-[104px] left-3 bottom-auto max-h-[calc(100dvh-164px)] overflow-auto tactical-scroll z-20 w-[280px] max-w-[calc(100vw-24px)] tactical-panel rounded-lg p-3.5 flex flex-col gap-3">
      <h2 className="font-mono uppercase text-[11px] tracking-widest text-[#79cfdf]">
        {t.mode} editor
      </h2>
      {t.mode === "Terrain" && (
        <div className="grid grid-cols-2 gap-1.5">
          {brushes.map((b) => (
            <button
              key={b}
              className="chip"
              aria-pressed={t.brush === b}
              onClick={() => change({ brush: b })}
            >
              {b}
            </button>
          ))}
        </div>
      )}
      {(t.mode === "Terrain" || t.mode === "Factions") && (
        <label>
          Brush radius <b>{t.radius} cells</b>
          <input
            className="tactical-range"
            type="range"
            min="1"
            max="12"
            value={t.radius}
            onChange={(e) => change({ radius: +e.target.value })}
          />
        </label>
      )}
      {t.mode === "Terrain" && (
        <>
          <label>
            Strength <b>{t.strength.toLocaleString()} m</b>
            <input
              className="tactical-range"
              type="range"
              min="50"
              max="10000"
              step="50"
              value={t.strength}
              onChange={(e) => change({ strength: +e.target.value })}
            />
          </label>
          <div className="flex gap-1.5 items-center">
            Falloff{" "}
            {["Soft", "Hard"].map((k, i) => (
              <button
                className="chip flex-1"
                key={k}
                aria-pressed={t.soft === !i}
                onClick={() => change({ soft: !i })}
              >
                {k}
              </button>
            ))}
          </div>
          <p>
            {t.brush === "Flatten"
              ? "Drag from the elevation you want to sample."
              : "Drag to sculpt. Release to update drainage and coastlines."}
          </p>
        </>
      )}
      {t.mode === "Factions" && <Politics {...props} />}
      {t.mode === "Settlements" && (
        <>
          <div className="flex gap-1.5">
            {(["Place", "Move", "Delete"] as const).map((k) => (
              <button
                key={k}
                className="chip flex-1"
                aria-pressed={t.settlement === k}
                onClick={() => change({ settlement: k })}
              >
                {k}
              </button>
            ))}
          </div>
          {t.settlement === "Place" && (
            <label>
              Settlement tier
              <select
                value={t.tier}
                onChange={(e) =>
                  change({ tier: e.target.value as SettlementTier })
                }
              >
                {tiersOf(world).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          )}
          <p>
            {t.settlement === "Place"
              ? "Click an empty cell to establish a settlement, or select a marker to edit it."
              : t.settlement === "Move"
                ? "Drag a marker to an empty cell. Connected routes will follow."
                : "Click a settlement to delete it and its routes."}
          </p>
        </>
      )}
      {t.mode === "Routes" && (
        <>
          <label>
            Draw route
            <select
              value={t.technology}
              onChange={(e) =>
                change({ technology: e.target.value, from: null })
              }
            >
              {active.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <p>
            {!active.length
              ? "Enable a technology below."
              : start
                ? `From ${start.name} · Click a destination.`
                : "Click two settlements to link them. Select the first to manage its connections in the inspector."}
          </p>
          {start && (
            <button className="chip" onClick={() => change({ from: null })}>
              Cancel link
            </button>
          )}
          <TransitMatrix
            networks={world.networks}
            onChange={(ts) => {
              commit(edit.transitMatrix(world, ts));
              change({
                technology:
                  ts.find(
                    (x) => x.enabled && !active.some((a) => a.id === x.id),
                  )?.id ??
                  ts.find((x) => x.enabled)?.id ??
                  "",
                from: null,
              });
            }}
          />
        </>
      )}
      <div className="border-t border-slate-700/60 pt-2.5 text-slate-400 text-[10px]">
        Right drag or Space + drag to pan · Scroll to zoom
      </div>
    </aside>
  );
}
