"use client";
// Searchable dropdown used instead of a native <select> wherever the list is long (advisors,
// coaches, teams, clients, templates …). Click it, type a name or its first letters, and the list
// filters at once: case and accent insensitive, matching anywhere in the label, every typed word
// must match. Arrow keys + Enter pick an option, Escape closes. "Pinned" options (e.g. « Tous les
// conseillers », « Non attribuées ») always stay at the top of the list.
// The list is rendered in a portal with fixed positioning so it is never clipped by a modal or a
// scrolling table; on a phone it opens as a panel across the top of the screen, above the keyboard.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type SearchSelectOption = {
  value: string;
  label: string;
  /** Extra text shown in grey after the label; also searched. */
  hint?: string;
  /** Always listed first, whatever is typed (« Tous … », « Non attribuées »). */
  pinned?: boolean;
  /** Group heading; consecutive options with the same group are listed under it. */
  group?: string;
  disabled?: boolean;
};

type Props = {
  value: string;
  onChange: (value: string) => void;
  options: SearchSelectOption[];
  /** Shown on the button when no option has the current value. */
  placeholder?: string;
  searchPlaceholder?: string;
  /** Classes of the button (width …). Full width unless a `w-` class is given. It already looks like `.input`. */
  className?: string;
  /** Visual size: "md" = 36 px high like `.input`, "sm" = compact filter bar. */
  size?: "sm" | "md";
  /** Highlights the button (green border) when a filter is applied. */
  active?: boolean;
  disabled?: boolean;
  id?: string;
  title?: string;
  "aria-label"?: string;
};

/** Lower case, accents removed, so "eloise" finds « Éloïse ». */
export function normalizeSearch(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** 0 = label starts with the query, 1 = a word starts with each typed word, 2 = found inside, -1 = no match. */
function score(haystack: string, query: string): number {
  if (!query) return 0;
  const words = query.split(/\s+/).filter(Boolean);
  if (!words.every((w) => haystack.includes(w))) return -1;
  if (haystack.startsWith(query)) return 0;
  const parts = haystack.split(/[\s\-·'’(),.]+/);
  if (words.every((w) => parts.some((p) => p.startsWith(w)))) return 1;
  return 2;
}

const MOBILE_BP = 640;

export default function SearchSelect({
  value, onChange, options, placeholder = "Choisir…", searchPlaceholder = "Rechercher…",
  className = "", size = "md", active = false, disabled = false, id, title, ...rest
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxH: number; up: boolean; mobile: boolean } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const q = normalizeSearch(query);
    const pinned = options.filter((o) => o.pinned);
    const rest = options
      .map((o, i) => ({ o, i, s: o.pinned ? -1 : score(normalizeSearch(`${o.label} ${o.hint ?? ""}`), q) }))
      .filter((x) => x.s >= 0);
    // With a query, best matches first (stable); without one, original order (groups kept).
    if (q) rest.sort((a, b) => a.s - b.s || a.i - b.i);
    return [...pinned, ...rest.map((x) => x.o)];
  }, [options, query]);

  const place = useCallback(() => {
    const b = btnRef.current?.getBoundingClientRect();
    if (!b) return;
    const vw = window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    if (vw < MOBILE_BP) {
      setPos({ top: 8, left: 8, width: vw - 16, maxH: Math.max(200, vh * 0.55), up: false, mobile: true });
      return;
    }
    const width = Math.min(Math.max(b.width, 240), vw - 16);
    const left = Math.min(Math.max(8, b.left), vw - width - 8);
    const below = vh - b.bottom - 12;
    const above = b.top - 12;
    const up = below < 260 && above > below;
    const maxH = Math.min(380, Math.max(160, up ? above : below));
    setPos({ top: up ? b.top - 4 : b.bottom + 4, left, width, maxH, up, mobile: false });
  }, []);

  const openList = useCallback((initial = "") => {
    if (disabled) return;
    setQuery(initial);
    setOpen(true);
  }, [disabled]);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    setQuery("");
    if (refocus) btnRef.current?.focus();
  }, []);

  const pick = useCallback((o: SearchSelectOption | undefined) => {
    if (!o || o.disabled) return;
    if (o.value !== value) onChange(o.value);
    close();
  }, [value, onChange, close]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const onMove = () => place();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    window.visualViewport?.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      window.visualViewport?.removeEventListener("resize", onMove);
    };
  }, [open, place]);

  // Focus the search box when opening; start on the selected option.
  useEffect(() => {
    if (!open) return;
    const i = filtered.findIndex((o) => o.value === value);
    setCursor(i >= 0 && !query ? i : firstEnabled(filtered));
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // New query: highlight the first real match (skip pinned « Tous … » rows).
  useEffect(() => {
    if (!open || !query) return;
    const i = filtered.findIndex((o) => !o.pinned && !o.disabled);
    setCursor(i >= 0 ? i : firstEnabled(filtered));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor, open, filtered]);

  // Click / tap outside closes.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      close(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
    };
  }, [open, close]);

  const move = (delta: number) => {
    if (filtered.length === 0) return;
    let i = cursor;
    for (let n = 0; n < filtered.length; n++) {
      i = (i + delta + filtered.length) % filtered.length;
      if (!filtered[i].disabled) break;
    }
    setCursor(i);
  };

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); move(1); break;
      case "ArrowUp": e.preventDefault(); move(-1); break;
      case "PageDown": e.preventDefault(); move(8); break;
      case "PageUp": e.preventDefault(); move(-8); break;
      case "Enter": e.preventDefault(); pick(filtered[cursor]); break;
      case "Escape": e.preventDefault(); e.stopPropagation(); close(); break;
      case "Tab": close(false); break;
    }
  };

  const onButtonKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openList();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Typing on the closed button starts a search with that letter.
      e.preventDefault();
      openList(e.key);
    }
  };

  const sizeCls = size === "sm" ? "h-8 text-xs pl-2.5" : "h-9 text-sm pl-3";
  const label = selected ? selected.label : placeholder;

  let lastGroup: string | undefined;
  const panel = open && pos && (
    <>
      {pos.mobile && <div className="fixed inset-0 z-[99] bg-slate-900/30" aria-hidden onMouseDown={(e) => e.preventDefault()} />}
      <div
        ref={panelRef}
        className="fixed z-[100] flex flex-col overflow-hidden rounded-lg bg-white shadow-overlay animate-fade-rise"
        style={{
          left: pos.left,
          width: pos.width,
          maxHeight: pos.maxH,
          ...(pos.up ? { bottom: (window.visualViewport?.height ?? window.innerHeight) - pos.top } : { top: pos.top }),
        }}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-slate-200 px-3">
          <svg className="w-4 h-4 flex-shrink-0 text-slate-400" fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            inputMode="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={filtered[cursor] ? `${listId}-${cursor}` : undefined}
            aria-label={searchPlaceholder}
            className="h-10 w-full bg-transparent text-base sm:text-sm text-ink placeholder:text-slate-400 focus:outline-none"
            placeholder={searchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
          />
          {query && (
            <button type="button" className="text-xs text-slate-500 hover:text-ink" onClick={() => { setQuery(""); inputRef.current?.focus(); }}>
              Effacer
            </button>
          )}
          {pos.mobile && (
            <button type="button" className="text-sm font-medium text-brand-700" onClick={() => close()}>
              Fermer
            </button>
          )}
        </div>
        <ul ref={listRef} id={listId} role="listbox" className="flex-1 overflow-y-auto overscroll-contain py-1">
          {filtered.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Aucun résultat</li>}
          {filtered.map((o, i) => {
            const heading = !query && o.group && o.group !== lastGroup ? o.group : null;
            if (!o.pinned) lastGroup = o.group;
            const isSel = o.value === value;
            const isCur = i === cursor;
            const showDivider = !o.pinned && i > 0 && filtered[i - 1].pinned;
            return (
              <li key={`${o.value}-${i}`} role="presentation">
                {showDivider && <div className="my-1 border-t border-slate-100" />}
                {heading && <div className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{heading}</div>}
                <div
                  id={`${listId}-${i}`}
                  data-idx={i}
                  role="option"
                  aria-selected={isSel}
                  aria-disabled={o.disabled || undefined}
                  className={`mx-1 flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 sm:py-1.5 text-sm ${
                    o.disabled ? "cursor-not-allowed text-slate-400" : isCur ? "bg-brand-50 text-ink" : "text-ink hover:bg-slate-50"
                  } ${isSel ? "font-semibold" : ""}`}
                  onMouseMove={() => !o.disabled && cursor !== i && setCursor(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(o)}
                >
                  <span className="min-w-0 flex-1 truncate">
                    <Highlight text={o.label} query={query} />
                    {o.hint && <span className="ml-1.5 font-normal text-slate-400">{o.hint}</span>}
                  </span>
                  {isSel && (
                    <svg className="w-4 h-4 flex-shrink-0 text-brand-600" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );

  return (
    <>
      <button
        ref={btnRef}
        id={id}
        type="button"
        title={title ?? (selected ? selected.label : undefined)}
        aria-label={rest["aria-label"]}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onButtonKey}
        className={`relative inline-flex items-center rounded-lg border bg-white pr-8 text-left text-ink transition-[border-color,box-shadow]
          hover:border-slate-400 focus:outline-none focus:ring-[3px] focus:ring-brand-500/15 focus:border-brand-500
          disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500
          ${open ? "border-brand-500 ring-[3px] ring-brand-500/15" : active ? "border-brand-400" : "border-slate-300"}
          ${sizeCls} ${/(^|\s)!?(w-|min-w-)/.test(className) ? "" : "w-full"} ${className}`}
      >
        <span className={`block truncate ${selected ? "" : "text-slate-400"}`}>{label}</span>
        <svg className="pointer-events-none absolute right-2.5 top-1/2 w-4 h-4 -translate-y-1/2 text-slate-500" fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M8 9l4-4 4 4m0 6l-4 4-4-4" />
        </svg>
      </button>
      {panel && typeof document !== "undefined" ? createPortal(panel, document.body) : null}
    </>
  );
}

function firstEnabled(list: SearchSelectOption[]): number {
  const i = list.findIndex((o) => !o.disabled);
  return i < 0 ? 0 : i;
}

/** Bolds the typed words inside the label (accent-insensitive). */
function Highlight({ text, query }: { text: string; query: string }) {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return <>{text}</>;
  // normalizeSearch keeps one char per char for Latin text once combining marks are gone,
  // so map positions on a per-character normalisation of the original.
  const chars = Array.from(text);
  const norm = chars.map((c) => normalizeSearch(c) || c.toLowerCase());
  const flat = norm.join("");
  if (flat.length !== chars.length) return <>{text}</>;
  const mark = new Array(chars.length).fill(false);
  for (const w of words) {
    let from = 0;
    for (;;) {
      const at = flat.indexOf(w, from);
      if (at < 0) break;
      for (let k = at; k < at + w.length; k++) mark[k] = true;
      from = at + w.length;
    }
  }
  const out: React.ReactNode[] = [];
  let buf = "";
  let on = mark[0];
  chars.forEach((c, i) => {
    if (mark[i] !== on) {
      out.push(on ? <strong key={i} className="font-semibold text-brand-700">{buf}</strong> : buf);
      buf = "";
      on = mark[i];
    }
    buf += c;
  });
  out.push(on ? <strong key="end" className="font-semibold text-brand-700">{buf}</strong> : buf);
  return <>{out}</>;
}
