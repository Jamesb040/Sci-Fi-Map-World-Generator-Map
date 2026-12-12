import { useState } from 'react';
import { LINE_STYLES, PHYSICS_MODES, PhysicsMode, TransitTech, WorldNetworks } from '../engine/types';

export function TechSwatch({ tech }: { tech: TransitTech }) {
  const arc = tech.lineStyle === 'arc' || tech.physicsMode === 'orbital_arc';
  const dash = tech.lineStyle === 'dashed' ? '5 3' : tech.lineStyle === 'dotted' ? '1 3' : undefined;
  return (
    <svg width="22" height="12" className="shrink-0" fill="none" stroke={tech.color} strokeWidth="1.7" strokeLinecap="round">
      {tech.physicsMode === 'instant_link' ? <circle cx="11" cy="6" r="4" /> :
        <path d={arc ? 'M1 10 Q11 -5 21 10' : 'M1 6 H21'} strokeDasharray={dash} />}
    </svg>
  );
}

const modes: Record<PhysicsMode, string> = {
  surface_path: 'Surface path', liquid_path: 'Liquid path', aero_corridor: 'Aero corridor',
  orbital_arc: 'Orbital arc', instant_link: 'Instant link',
};

export function TransitMatrix({ networks, onChange }: {
  networks: WorldNetworks;
  onChange: (techs: TransitTech[]) => void;
}) {
  const { transitTechs, routes } = networks;
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const field = 'min-w-0 rounded bg-slate-900 px-2 py-1.5 border border-slate-700 text-slate-200';
  return (
    <section className="border-t border-slate-800/80 pt-3 text-[11px] text-slate-300">
      <div className="flex justify-between font-mono uppercase tracking-wider text-[10px] text-slate-400 mb-2">
        Transit Tech Matrix <span>{routes.length} routes</span>
      </div>
      {transitTechs.map(tech => (
        <label key={tech.id} className="flex items-center gap-2 py-1.5 hover:bg-slate-800/50 cursor-pointer" title={modes[tech.physicsMode]}>
          <input type="checkbox" className="accent-[#56b4c9]" checked={tech.enabled}
            onChange={() => onChange(transitTechs.map(t => t === tech ? { ...t, enabled: !t.enabled } : t))} />
          <TechSwatch tech={tech} />
          <span className={`break-words min-w-0 ${tech.enabled ? 'text-slate-100' : 'text-slate-400'}`}>{tech.name}</span>
          <span className="ml-auto text-slate-400 font-mono">{tech.enabled ? routes.filter(r => r.techId === tech.id).length : '–'}</span>
        </label>
      ))}
      {!adding ? <button className="w-full mt-2 py-2 rounded border border-dashed border-slate-600 text-[#80d4e6] cursor-pointer"
        onClick={() => setAdding(true)}>+ Add Custom Tech</button> :
        <form className="grid gap-2 mt-2" onSubmit={e => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          let n = 1;
          while (transitTechs.some(t => t.id === `custom_${n}`)) n++;
          onChange([...transitTechs, { id: `custom_${n}`, name: name.trim(), prefix: `X${n}`, enabled: true,
            color: String(data.get('color')), physicsMode: data.get('mode') as PhysicsMode,
            lineStyle: data.get('style') as TransitTech['lineStyle'] }]);
          setName('');
          setAdding(false);
        }}>
          <input autoFocus required aria-label="Technology name" placeholder="Technology name" className={field}
            value={name} onChange={e => setName(e.target.value)} />
          <select name="mode" aria-label="Routing physics" className={field}>
            {PHYSICS_MODES.map(m => <option key={m} value={m}>{modes[m]}</option>)}
          </select>
          <div className="flex items-center gap-2">
            <input name="color" type="color" defaultValue="#ff748b" aria-label="Stroke color" className="cursor-pointer" />
            <select name="style" aria-label="Line style" className={`${field} flex-1 capitalize`}>
              {LINE_STYLES.map(s => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div className="flex justify-end gap-4">
            <button type="button" onClick={() => setAdding(false)}>Cancel</button>
            <button disabled={!name.trim()} className="bg-[#56b4c9] text-slate-950 rounded px-3 py-1.5 font-semibold disabled:opacity-50">Add &amp; enable</button>
          </div>
        </form>}
    </section>
  );
}
