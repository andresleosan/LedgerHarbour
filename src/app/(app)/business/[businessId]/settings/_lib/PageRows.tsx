import Link from "next/link";

import s from "./settings.module.css";

export interface PageRow { key: string; href: string; title: string; hint: string }

/** Settings pages as rows: the name and one phrase about what is inside. */
export function PageRows({ rows }: { rows: readonly PageRow[] }) {
  return (
    <ul className={`lh-card ${s.pageList}`}>
      {rows.map((row) => (
        <li key={row.key}>
          <Link className={s.pageLink} href={row.href}>
            <span className={s.rowMain}>
              <span className={s.rowTitle}>{row.title}</span>
              <span className={s.rowMeta}>{row.hint}</span>
            </span>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </Link>
        </li>
      ))}
    </ul>
  );
}
