import React, { useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { DialogBody, DialogButton, DialogFooter, DialogHeader, DialogLink, DialogShell, DialogWidth } from "./DialogShell.tsx";

//*API imperativa de modales (reemplaza a SweetAlert2). Cada funcion devuelve
//una Promise y se puede llamar desde cualquier sitio: componentes de clase,
//funciones o el motor. Un unico host se monta en su propio root de React.

export type Tone = "success" | "error" | "warning" | "info";

const TONE: Record<Tone, { icon: string; border: string; text: string }> = {
  success: { icon: "✔", border: "border-green-500", text: "text-green-300" },
  error: { icon: "✕", border: "border-red-500", text: "text-red-300" },
  warning: { icon: "⚠", border: "border-amber-500", text: "text-amber-300" },
  info: { icon: "ℹ", border: "border-sky-500", text: "text-sky-300" },
};

//*---- Store ----
type Entry = { id: number; render: (close: (value: any) => void) => React.ReactNode; resolve: (value: any) => void; dismiss: any };
type ToastEntry = { id: number; message: string; title?: string; tone: Tone };

let nextId = 1;
let dialogs: Array<Entry> = [];
let toasts: Array<ToastEntry> = [];
let snapshot = { dialogs, toasts };
const listeners = new Set<() => void>();
let mounted = false;

function emit() {
  snapshot = { dialogs, toasts };
  listeners.forEach(l => l());
}
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

function ensureHost() {
  if (mounted) { return; }
  mounted = true;
  const div = document.createElement("div");
  div.id = "dialog-host";
  document.body.appendChild(div);
  createRoot(div).render(<DialogHost />);
}

function open<T>(dismiss: T, render: Entry["render"]): Promise<T> {
  ensureHost();
  return new Promise<T>(resolve => {
    dialogs = [...dialogs, { id: nextId++, render, resolve, dismiss }];
    emit();
  });
}

function closeEntry(id: number, value: any) {
  const entry = dialogs.find(d => d.id === id);
  if (!entry) { return; }
  dialogs = dialogs.filter(d => d.id !== id);
  emit();
  entry.resolve(value);
}

/** true si hay algun modal abierto (de esta API o un DialogShell propio). */
export function isDialogOpen(): boolean {
  return dialogs.length > 0 || document.querySelector("[data-dialog-shell]") !== null;
}

function DialogHost() {
  const state = useSyncExternalStore(subscribe, () => snapshot);
  return <>
    {state.dialogs.map(d => <React.Fragment key={d.id}>{d.render(value => closeEntry(d.id, value))}</React.Fragment>)}
    {state.toasts.length > 0 && <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[1100] flex flex-col gap-2 items-center pointer-events-none">
      {state.toasts.map(t => <div key={t.id} onClick={() => dismissToast(t.id)}
        className={`pointer-events-auto cursor-pointer bg-neutral-800 text-neutral-100 rounded-lg shadow-2xl border-l-4 ${TONE[t.tone].border} px-3 py-2 text-sm flex items-start gap-2 max-w-md`}>
        <span className={TONE[t.tone].text}>{TONE[t.tone].icon}</span>
        <div className="min-w-0">
          {t.title && <div className="font-semibold">{t.title}</div>}
          <div className="break-words whitespace-pre-wrap">{t.message}</div>
        </div>
      </div>)}
    </div>}
  </>;
}

//*---- Toast ----
function dismissToast(id: number) {
  toasts = toasts.filter(t => t.id !== id);
  emit();
}

/** Aviso breve arriba al centro, sin bloquear la UI. */
export function toast(opts: { message: string; title?: string; tone?: Tone; timeout?: number }) {
  ensureHost();
  const id = nextId++;
  toasts = [...toasts, { id, message: opts.message, title: opts.title, tone: opts.tone ?? "info" }];
  emit();
  setTimeout(() => dismissToast(id), opts.timeout ?? 2500);
}

//*---- Alert ----
export interface AlertOptions { title: string; message?: string; tone?: Tone; okText?: string }

/** Mensaje con un solo boton. */
export function alertDialog(opts: AlertOptions): Promise<void> {
  const tone = TONE[opts.tone ?? "info"];
  return open<void>(undefined, close => <DialogShell width="sm" onClose={() => close(undefined)}>
    <DialogHeader icon={<span className={tone.text}>{tone.icon}</span>} title={opts.title} border={!!opts.message} />
    {opts.message && <DialogBody>
      <div className={`border-l-4 ${tone.border} pl-3 text-sm whitespace-pre-wrap break-words`}>{opts.message}</div>
    </DialogBody>}
    <DialogFooter>
      <DialogButton variant="primary" autoFocus onClick={() => close(undefined)}>{opts.okText ?? "Aceptar"}</DialogButton>
    </DialogFooter>
  </DialogShell>);
}

/** Atajo para errores capturados en un catch. */
export function errorDialog(title: string, err: unknown): Promise<void> {
  return alertDialog({ title, message: String((err as any)?.message ?? err ?? "").slice(0, 300), tone: "error" });
}

//*---- Confirm ----
export interface ConfirmOptions {
  title: string;
  message?: React.ReactNode;
  icon?: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  /** danger = accion destructiva (boton rojo, icono de aviso). */
  tone?: "danger" | "primary";
  focusCancel?: boolean;
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  const danger = opts.tone === "danger";
  return open<boolean>(false, close => <DialogShell width="sm" onClose={() => close(false)}>
    <DialogHeader icon={opts.icon ?? (danger ? <span className="text-amber-300">⚠</span> : "❓")} title={opts.title} border={!!opts.message} />
    {opts.message && <DialogBody><div className="text-sm text-neutral-300 whitespace-pre-wrap break-words">{opts.message}</div></DialogBody>}
    <DialogFooter>
      <DialogButton autoFocus={opts.focusCancel} onClick={() => close(false)}>{opts.cancelText ?? "Cancelar"}</DialogButton>
      <DialogButton variant={danger ? "danger" : "primary"} autoFocus={!opts.focusCancel} onClick={() => close(true)}>
        {opts.confirmText ?? "Aceptar"}
      </DialogButton>
    </DialogFooter>
  </DialogShell>);
}

//*---- Prompt ----
export interface PromptOptions {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmText?: string;
  cancelText?: string;
  monospace?: boolean;
  /** Devuelve un mensaje de error para bloquear Aceptar, o null si es valido. Vacio siempre bloquea. */
  validate?: (value: string) => string | null;
}

function PromptView({ opts, close }: { opts: PromptOptions; close: (v: string | null) => void }) {
  const [value, setValue] = useState(opts.defaultValue ?? "");
  const trimmed = value.trim();
  const error = trimmed === "" ? null : opts.validate?.(trimmed) ?? null;
  const canSubmit = trimmed !== "" && !error;
  const submit = () => { if (canSubmit) { close(trimmed); } };
  return <DialogShell width="sm" onClose={() => close(null)}>
    <DialogHeader icon={opts.icon ?? "✎"} title={opts.title} subtitle={opts.subtitle} />
    <DialogBody>
      {opts.label && <div className="text-xs text-neutral-400 mb-1">{opts.label}</div>}
      <input data-autofocus="" spellCheck={false} value={value} placeholder={opts.placeholder}
        className={`w-full bg-neutral-900 border rounded px-2 py-1 outline-none ${opts.monospace ? "font-mono" : ""} ${error ? "border-red-500 text-red-300" : "border-neutral-600 focus:border-sky-500"}`}
        onFocus={ev => ev.target.select()}
        onChange={ev => setValue(ev.target.value)}
        onKeyDown={ev => { if (ev.key === "Enter") { ev.preventDefault(); submit(); } }} />
    </DialogBody>
    <DialogFooter left={error && <span className="text-sm text-red-400 truncate" title={error}>✕ {error}</span>}>
      <DialogButton onClick={() => close(null)}>{opts.cancelText ?? "Cancelar"}</DialogButton>
      <DialogButton variant="primary" disabled={!canSubmit} onClick={submit}>{opts.confirmText ?? "Aceptar"}</DialogButton>
    </DialogFooter>
  </DialogShell>;
}

/** Pide un texto. Resuelve con el valor (sin espacios en los extremos) o null si se cancela. */
export function promptDialog(opts: PromptOptions): Promise<string | null> {
  return open<string | null>(null, close => <PromptView opts={opts} close={close} />);
}

//*---- Select ----
export interface SelectOption { value: string; label: string; description?: string; icon?: React.ReactNode }

/** Eleccion entre tarjetas: un clic elige. Resuelve con el value o null si se cancela. */
export function selectDialog(opts: { title: string; subtitle?: string; icon?: React.ReactNode; options: Array<SelectOption>; cancelText?: string }): Promise<string | null> {
  return open<string | null>(null, close => <DialogShell width="md" onClose={() => close(null)}>
    <DialogHeader icon={opts.icon ?? "✚"} title={opts.title} subtitle={opts.subtitle} />
    <DialogBody className="grid grid-cols-2 gap-2">
      {opts.options.map((o, i) => <button key={o.value} data-autofocus={i === 0 ? "" : undefined} onClick={() => close(o.value)}
        className="flex items-center gap-3 rounded p-3 text-left bg-neutral-900/60 border border-neutral-700 hover:border-sky-500 hover:bg-sky-950/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">
        {o.icon && <div className="w-10 h-10 shrink-0 rounded bg-neutral-700 flex items-center justify-center text-xl">{o.icon}</div>}
        <div className="min-w-0">
          <div className="font-semibold text-sm">{o.label}</div>
          {o.description && <div className="text-xs text-neutral-400">{o.description}</div>}
        </div>
      </button>)}
    </DialogBody>
    <DialogFooter>
      <DialogButton onClick={() => close(null)}>{opts.cancelText ?? "Cancelar"}</DialogButton>
    </DialogFooter>
  </DialogShell>);
}

//*---- Text ----
function TextView({ opts, close }: { opts: TextOptions; close: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard.writeText(opts.text).then(() => setCopied(true)).catch(() => setCopied(false));
  return <DialogShell width={opts.width ?? "lg"} onClose={close}>
    <DialogHeader icon={opts.icon ?? "📄"} title={opts.title} subtitle={opts.subtitle} />
    <DialogBody>
      <textarea readOnly spellCheck={false} value={opts.text}
        className="w-full h-96 max-h-[50vh] font-mono text-xs bg-neutral-950 border border-neutral-700 rounded p-2 resize-none" />
      {opts.hint && <div className="text-xs text-neutral-400 mt-2">{opts.hint}</div>}
    </DialogBody>
    <DialogFooter left={<DialogLink onClick={copy}>{copied ? "✓ Copiado" : "Copiar"}</DialogLink>}>
      <DialogButton variant="primary" autoFocus onClick={close}>Cerrar</DialogButton>
    </DialogFooter>
  </DialogShell>;
}

export interface TextOptions { title: string; subtitle?: string; icon?: React.ReactNode; text: string; hint?: string; width?: DialogWidth }

/** Texto de solo lectura (JSON, scripts generados) con boton de copiar. */
export function textDialog(opts: TextOptions): Promise<void> {
  return open<void>(undefined, close => <TextView opts={opts} close={() => close(undefined)} />);
}
