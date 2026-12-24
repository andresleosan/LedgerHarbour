const ICONS: Record<string, string> = {
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  bank: "M3 9l9-5 9 5M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18",
  portfolio: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  admin: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  invoices: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  documents: "M7 3h7l5 5v13H7zM14 3v5h5",
  movements: "M7 7h13M16 3l4 4-4 4M17 17H4M8 13l-4 4 4 4",
  sales: "M4 4h8l8.5 8.5-8 8L4 12zM8 8h.01",
  year: "M4 6h16v15H4zM4 10h16M8 3v6M16 3v6",
  settings: "M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4",
  more: "M5 12h.01M12 12h.01M19 12h.01",
};

/** A known icon name, or the `d` of a 24 by 24 path (registered items bring their own). */
export default function NavIcon({ name, className }: { name: string; className?: string }) {
  const path = name in ICONS ? ICONS[name] : name;
  return (
    <svg className={className} viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={name === "more" ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
