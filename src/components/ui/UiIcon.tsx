/**
 * Small outline icons drawn in the current text colour, used where the
 * interface used to show an emoji that carries meaning (attachment, phone
 * appointment, boost …). Purely presentational.
 */
const PATHS = {
  phone:      "M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z",
  paperclip:  "M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13",
  mic:        "M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z",
  trash:      "M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16",
  bell:       "M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9",
  bellOff:    "M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341a6.01 6.01 0 00-1.9 1.03M6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h11m-6 0v1a3 3 0 006 0v-1M3 3l18 18",
  monitor:    "M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z",
  bolt:       "M13 10V3L4 14h7v7l9-11h-7z",
  checkCircle:"M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z",
  xCircle:    "M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z",
  plug:       "M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1",
} as const;

export type UiIconName = keyof typeof PATHS;

export default function UiIcon({ name, className = "w-4 h-4" }: { name: UiIconName; className?: string }) {
  return (
    <svg className={`${className} inline-block flex-shrink-0 align-[-0.125em]`} fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d={PATHS[name]} />
    </svg>
  );
}

/** Rank 1–3 marker (replaces the gold / silver / bronze medal emojis). */
export function RankMedal({ rank }: { rank: 1 | 2 | 3 }) {
  const cls = rank === 1
    ? "bg-amber-100 text-amber-800 border-amber-300"
    : rank === 2
      ? "bg-slate-100 text-slate-700 border-slate-300"
      : "bg-orange-100 text-orange-800 border-orange-300";
  return (
    <span className={`inline-flex w-6 h-6 items-center justify-center rounded-full border text-xs font-semibold ${cls}`} aria-label={`${rank}e`}>
      {rank}
    </span>
  );
}
