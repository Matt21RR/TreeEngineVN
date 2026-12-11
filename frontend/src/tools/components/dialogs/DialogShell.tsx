import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

//*Piezas visuales comunes de los modales del editor (estilo del dialogo de
//sincronizacion de assets): fondo oscuro, tarjeta neutral-800, cabecera con
//icono/titulo/subtitulo/chips, cuerpo con scroll y pie con acciones.

export type DialogWidth = "sm" | "md" | "lg";
const WIDTH: Record<DialogWidth, string> = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl" };

const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

interface ShellProps {
  onClose: () => void;
  /** Mientras es true no se cierra con Esc ni haciendo clic fuera. */
  busy?: boolean;
  width?: DialogWidth;
  children: React.ReactNode;
}

export function DialogShell({ onClose, busy, width = "lg", children }: ShellProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  //*Contenedor propio en vez de document.body: React escucha en el contenedor del
  //portal, asi el stopPropagation de abajo corta el evento antes de llegar a body
  //(donde escucha el teclado del juego).
  const [container] = useState(() => document.createElement("div"));
  useLayoutEffect(() => {
    document.body.appendChild(container);
    return () => { container.remove(); };
  }, [container]);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const card = cardRef.current;
    (card?.querySelector<HTMLElement>("[data-autofocus]") ?? card)?.focus();
    return () => {
      //*Solo devuelve el foco si nadie lo movio a otro sitio al cerrar.
      const now = document.activeElement;
      if (prev && document.contains(prev) && (!now || now === document.body || card?.contains(now))) { prev.focus(); }
    };
  }, []);

  const onKeyDown = (ev: React.KeyboardEvent) => {
    //*El modal se queda el teclado: ni el juego (body) ni los atajos del editor lo ven.
    ev.stopPropagation();
    ev.nativeEvent.stopImmediatePropagation();
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (!busy) { onClose(); }
    } else if (ev.key === "Tab" && cardRef.current) {
      const items = Array.from(cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) { ev.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      const active = document.activeElement;
      if (ev.shiftKey && (active === first || active === cardRef.current)) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && active === last) { ev.preventDefault(); first.focus(); }
    }
  };

  return createPortal(
    <div data-dialog-shell="" className="fixed inset-0 z-[1000] bg-black/70 flex items-center justify-center p-4"
      onKeyDown={onKeyDown}
      onMouseDown={ev => { if (ev.target === ev.currentTarget && !busy) { onClose(); } }}>
      <div ref={cardRef} tabIndex={-1} role="dialog" aria-modal="true"
        className={`bg-neutral-800 text-neutral-100 rounded-lg shadow-2xl w-full ${WIDTH[width]} max-h-[90vh] flex flex-col outline-none`}>
        {children}
      </div>
    </div>,
    container,
  );
}

export function DialogHeader(props: { icon?: React.ReactNode; title: React.ReactNode; subtitle?: React.ReactNode; children?: React.ReactNode; border?: boolean }) {
  return <div className={`p-4 ${props.border === false ? "" : "border-b border-neutral-700"}`}>
    <div className="flex items-center gap-2">
      {props.icon && <span className="text-2xl">{props.icon}</span>}
      <div className="min-w-0">
        <div className="font-bold break-words">{props.title}</div>
        {props.subtitle && <div className="text-xs text-neutral-400 break-words">{props.subtitle}</div>}
      </div>
    </div>
    {props.children && <div className="flex flex-wrap gap-1.5 mt-3">{props.children}</div>}
  </div>;
}

export function DialogBody(props: { children: React.ReactNode; className?: string }) {
  return <div className={`p-4 overflow-y-auto flex-1 ${props.className ?? ""}`}>{props.children}</div>;
}

export function DialogFooter(props: { left?: React.ReactNode; children: React.ReactNode }) {
  return <div className="p-3 border-t border-neutral-700 flex items-center gap-2">
    {props.left}
    <div className="flex-1" />
    {props.children}
  </div>;
}

export type ButtonVariant = "secondary" | "primary" | "danger";
const VARIANT: Record<ButtonVariant, string> = {
  secondary: "bg-neutral-700 hover:bg-neutral-600",
  primary: "bg-green-700 hover:bg-green-600 font-semibold",
  danger: "bg-red-700 hover:bg-red-600 font-semibold",
};

export function DialogButton(props: { variant?: ButtonVariant; disabled?: boolean; autoFocus?: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  const style = props.disabled ? "bg-neutral-700 text-neutral-500 cursor-not-allowed font-semibold" : VARIANT[props.variant ?? "secondary"];
  return <button className={`px-3 py-1 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 ${style}`}
    disabled={props.disabled} title={props.title} data-autofocus={props.autoFocus ? "" : undefined} onClick={props.onClick}>
    {props.children}
  </button>;
}

/** Accion discreta a la izquierda del pie ("Ver JSON resultante", "Copiar"...). */
export function DialogLink(props: { onClick: () => void; children: React.ReactNode }) {
  return <button className="text-sm text-neutral-400 hover:text-neutral-100" onClick={props.onClick}>{props.children}</button>;
}

export function Chip(props: { n: number; label: string; tone: string }) {
  if (props.n === 0) { return null; }
  return <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${props.tone}`}>{props.n} {props.label}</span>;
}

export function Section(props: { title: string; tone: string; children: React.ReactNode; hint?: string }) {
  return <div className={`border-l-4 ${props.tone} pl-3 mb-4`}>
    <div className="font-semibold text-sm mb-1">{props.title}</div>
    {props.hint && <div className="text-xs text-neutral-400 mb-2">{props.hint}</div>}
    <div className="flex flex-col gap-1.5">{props.children}</div>
  </div>;
}
