import React, { useMemo, useState } from "react";
import { ApplyAssetIndexSync, AssetIndexType, IndexEntry, SyncEntry, SyncReport } from "../../backend.ts";
import { Chip, DialogBody, DialogButton, DialogFooter, DialogHeader, DialogLink, DialogShell, Section } from "./dialogs/DialogShell.tsx";

//*Vista previa de la sincronizacion de un indice de assets (textures.json,
//sounds.json, models.json) con los archivos reales. El calculo lo hace Go
//(PlanAssetIndexSync); aqui el usuario reasigna alias huerfanos (renombres),
//edita las claves nuevas y confirma. Nada se escribe hasta "Aplicar".

const TYPE_LABEL: Record<AssetIndexType, { one: string; icon: string }> = {
  texture: { one: "textura", icon: "🖼" },
  sound: { one: "sonido", icon: "🔊" },
  model: { one: "modelo", icon: "🧊" },
};

const REMOVE = "";

interface Props {
  report: SyncReport;
  onClose: () => void;
  onApplied: (report: SyncReport) => void;
}

export function buildFinalEntries(
  report: SyncReport,
  reassign: Record<string, string>,
  keyEdits: Record<string, string>,
  excluded: Record<string, boolean>,
): IndexEntry[] {
  const claimed = new Set(Object.values(reassign).filter(p => p !== REMOVE));
  const out: IndexEntry[] = [];
  for (const e of report.entries) {
    if (e.status === "removed") {
      const target = reassign[e.key] ?? e.suggested ?? REMOVE;
      if (target !== REMOVE) { out.push({ key: e.key, path: target }); }
    } else if (e.status === "added") {
      if (claimed.has(e.path) || excluded[e.path]) { continue; }
      out.push({ key: keyEdits[e.path] ?? e.key, path: e.path });
    } else {
      out.push(e.raw !== undefined ? { key: e.key, path: e.path, raw: e.raw } : { key: e.key, path: e.path });
    }
  }
  return out;
}

function previewJson(entries: IndexEntry[]): string {
  if (entries.length === 0) { return "{}"; }
  const lines = entries.map(e => `\t${JSON.stringify(e.key)}: ${JSON.stringify(e.raw !== undefined ? e.raw : e.path)}`);
  return "{\n" + lines.join(",\n") + "\n}";
}

function Thumb(props: { report: SyncReport; path: string }) {
  const [broken, setBroken] = useState(false);
  const icon = TYPE_LABEL[props.report.typeFile]?.icon ?? "📄";
  if (props.report.typeFile !== "texture" || broken) {
    return <div className="w-12 h-12 shrink-0 rounded bg-neutral-700 flex items-center justify-center text-xl">{icon}</div>;
  }
  const src = props.report.dir.replace(/\/$/, "") + "/" + props.path.replace(/^\.\//, "");
  return <img src={src} onError={() => setBroken(true)}
    className="w-12 h-12 shrink-0 rounded bg-neutral-700 object-contain" />;
}

export default function AssetSyncDialog({ report, onClose, onApplied }: Props) {
  const [reassign, setReassign] = useState<Record<string, string>>({});
  const [keyEdits, setKeyEdits] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<Record<string, boolean>>({});
  const [showKept, setShowKept] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const by = (s: SyncEntry["status"]) => report.entries.filter(e => e.status === s);
    return { kept: by("kept"), added: by("added"), removed: by("removed"), fixed: by("pathFixed"), invalid: by("invalid") };
  }, [report]);

  const targetOf = (e: SyncEntry) => reassign[e.key] ?? e.suggested ?? REMOVE;
  const claimedBy = useMemo(() => {
    const m: Record<string, string> = {};
    groups.removed.forEach(e => { const t = targetOf(e); if (t !== REMOVE) { m[t] = e.key; } });
    return m;
  }, [groups, reassign]);

  const finalEntries = useMemo(
    () => buildFinalEntries(report, reassign, keyEdits, excluded),
    [report, reassign, keyEdits, excluded],
  );

  //*Claves vacias o repetidas bloquean Aplicar (Go tambien las rechaza).
  const badKeys = useMemo(() => {
    const count: Record<string, number> = {};
    finalEntries.forEach(e => { count[e.key] = (count[e.key] ?? 0) + 1; });
    return new Set(finalEntries.filter(e => e.key.trim() === "" || count[e.key] > 1).map(e => e.key));
  }, [finalEntries]);

  const removedCount = groups.removed.filter(e => targetOf(e) === REMOVE).length;
  const reassignedCount = groups.removed.length - removedCount;
  const addedCount = groups.added.filter(e => !claimedBy[e.path] && !excluded[e.path]).length;
  const renamedKeys = groups.added.filter(e => e.wantedKey || (keyEdits[e.path] !== undefined && keyEdits[e.path] !== e.key)).length;
  const wipesAll = report.scannedCount === 0 && removedCount > 0;
  const noChanges = addedCount === 0 && groups.removed.length === 0 && groups.fixed.length === 0 && report.indexExisted;
  const canApply = !saving && badKeys.size === 0 && (!wipesAll || confirmWipe);
  const label = TYPE_LABEL[report.typeFile] ?? { one: report.typeFile, icon: "📄" };

  const apply = () => {
    setSaving(true);
    setError(null);
    ApplyAssetIndexSync(report.dir, report.typeFile, finalEntries)
      .then(() => onApplied(report))
      .catch(err => { setError(String((err as any)?.message ?? err)); setSaving(false); });
  };

  const keyInput = (e: SyncEntry) => {
    const value = keyEdits[e.path] ?? e.key;
    const bad = badKeys.has(value);
    return <input
      className={`bg-neutral-900 border rounded px-1.5 py-0.5 font-mono text-sm w-48 ${bad ? "border-red-500 text-red-300" : "border-neutral-600"}`}
      value={value}
      title={bad ? "Alias vacio o repetido" : "Alias con el que se usa en los scripts"}
      onChange={ev => setKeyEdits({ ...keyEdits, [e.path]: ev.target.value })} />;
  };

  const subtitle = <>
    {report.scannedCount} archivo(s) de tipo {label.one} en {report.dir}
    {!report.indexExisted && " · el índice no existe, se creará"}
  </>;

  return (
    <DialogShell onClose={onClose} busy={saving}>
      <DialogHeader icon={label.icon} title={`Sincronizar ${report.indexPath}`} subtitle={subtitle}>
        <Chip n={addedCount} label="nuevos" tone="bg-green-700/60 text-green-100" />
        <Chip n={reassignedCount} label="reasignados" tone="bg-sky-700/60 text-sky-100" />
        <Chip n={removedCount} label="se eliminan" tone="bg-red-700/60 text-red-100" />
        <Chip n={renamedKeys} label="alias cambiados" tone="bg-amber-700/60 text-amber-100" />
        <Chip n={groups.fixed.length} label="rutas corregidas" tone="bg-blue-700/60 text-blue-100" />
        <Chip n={groups.kept.length} label="sin cambios" tone="bg-neutral-600 text-neutral-200" />
        {noChanges && <span className="text-sm text-green-300">✓ El índice ya está sincronizado.</span>}
      </DialogHeader>

      <DialogBody>
          {report.warnings.length > 0 && <div className="mb-4 rounded bg-amber-900/40 border border-amber-700 p-2 text-xs flex flex-col gap-0.5">
            {report.warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
          </div>}

          {wipesAll && <label className="mb-4 rounded bg-red-900/50 border border-red-600 p-3 text-sm flex gap-2 items-start">
            <input type="checkbox" checked={confirmWipe} onChange={ev => setConfirmWipe(ev.target.checked)} />
            <span>El directorio no tiene archivos de tipo {label.one}. Se eliminarán <b>{removedCount}</b> entradas del índice
              y los scripts que las usen dejarán de encontrarlas. Marca para confirmar.</span>
          </label>}

          {groups.removed.length > 0 && <Section title={`Alias sin archivo (${groups.removed.length})`} tone="border-red-500"
            hint="Si el archivo se renombró o movió, reasígnalo para conservar el alias y no romper los scripts.">
            {groups.removed.map(e => {
              const target = targetOf(e);
              const options = (e.candidates ?? []).filter(c => !claimedBy[c] || claimedBy[c] === e.key);
              return <div key={e.key} className={`flex items-center gap-3 rounded p-1.5 ${target === REMOVE ? "bg-red-950/40" : "bg-sky-950/40"}`}>
                {target === REMOVE ? <div className="w-12 h-12 shrink-0 rounded bg-neutral-700 flex items-center justify-center text-xl opacity-50">✕</div>
                  : <Thumb report={report} path={target} />}
                <div className="flex-1 min-w-0">
                  <div className="font-mono text-sm">{e.key}</div>
                  <div className="text-xs text-neutral-400 line-through truncate">{e.path}</div>
                </div>
                <span className="text-neutral-500">→</span>
                <select className="bg-neutral-900 border border-neutral-600 rounded px-1 py-0.5 text-sm max-w-[16rem]"
                  value={target} onChange={ev => setReassign({ ...reassign, [e.key]: ev.target.value })}>
                  <option value={REMOVE}>Eliminar alias</option>
                  {options.map(c => <option key={c} value={c}>{c}{c === e.suggested ? "  (sugerido)" : ""}</option>)}
                </select>
              </div>;
            })}
          </Section>}

          {groups.added.length > 0 && <Section title={`Archivos nuevos (${groups.added.length})`} tone="border-green-500">
            {groups.added.map(e => {
              const owner = claimedBy[e.path];
              const off = !!owner || !!excluded[e.path];
              return <div key={e.path} className={`flex items-center gap-3 rounded p-1.5 bg-green-950/30 ${off ? "opacity-40" : ""}`}>
                <input type="checkbox" checked={!off} disabled={!!owner} title="Incluir en el índice"
                  onChange={ev => setExcluded({ ...excluded, [e.path]: !ev.target.checked })} />
                <Thumb report={report} path={e.path} />
                <div className="flex-1 min-w-0">
                  <div className="text-xs text-neutral-300 truncate">{e.path}</div>
                  {owner ? <div className="text-xs text-sky-300">Asignado al alias «{owner}»</div>
                    : e.wantedKey && <div className="text-xs text-amber-300">{e.note} Se usará «{e.key}».</div>}
                </div>
                {!off && keyInput(e)}
              </div>;
            })}
          </Section>}

          {groups.fixed.length > 0 && <Section title={`Rutas corregidas (${groups.fixed.length})`} tone="border-blue-500"
            hint="Mismo archivo con otra grafía (./, barras o mayúsculas). En Linux las mayúsculas importan.">
            {groups.fixed.map(e => <div key={e.key} className="flex items-center gap-3 text-sm">
              <span className="font-mono w-40 truncate">{e.key}</span>
              <span className="text-neutral-400 line-through truncate">{e.prevPath}</span>
              <span className="text-neutral-500">→</span>
              <span className="truncate">{e.path}</span>
            </div>)}
          </Section>}

          {groups.invalid.length > 0 && <Section title={`Entradas no editables (${groups.invalid.length})`} tone="border-neutral-500"
            hint="No son rutas; se conservan sin cambios.">
            {groups.invalid.map(e => <div key={e.key} className="font-mono text-xs">{e.key}: {JSON.stringify(e.raw)}</div>)}
          </Section>}

          {groups.kept.length > 0 && <div className="text-sm">
            <button className="text-neutral-400 hover:text-neutral-100" onClick={() => setShowKept(!showKept)}>
              {showKept ? "▾" : "▸"} Sin cambios ({groups.kept.length})
            </button>
            {showKept && <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
              {groups.kept.map(e => <div key={e.key} className="truncate" title={e.note}>
                <span className="font-mono">{e.key}</span> <span className="text-neutral-500">{e.path}</span>{e.note && " ⚠"}
              </div>)}
            </div>}
          </div>}

          {showJson && <textarea readOnly spellCheck={false} value={previewJson(finalEntries)}
            className="mt-4 w-full h-64 font-mono text-xs bg-neutral-950 border border-neutral-700 rounded p-2 resize-none" />}
      </DialogBody>

      <DialogFooter left={<>
        <DialogLink onClick={() => setShowJson(!showJson)}>{showJson ? "Ocultar" : "Ver"} JSON resultante</DialogLink>
        {error && <span className="text-sm text-red-400 truncate" title={error}>✕ {error}</span>}
        {badKeys.size > 0 && <span className="text-sm text-red-400">Hay alias vacíos o repetidos.</span>}
      </>}>
        <DialogButton disabled={saving} onClick={onClose}>Cancelar</DialogButton>
        <DialogButton variant="primary" disabled={!canApply} onClick={apply}>{saving ? "Guardando…" : "Aplicar"}</DialogButton>
      </DialogFooter>
    </DialogShell>
  );
}
