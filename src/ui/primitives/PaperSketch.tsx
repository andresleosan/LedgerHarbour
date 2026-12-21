import type { DocZone, PaperKind } from "@/modules/documents/field-guide";

import styles from "./capture.module.css";

export interface PaperSketchProps {
  paper: PaperKind;
  /** The zone (or zones) to mark; the first is the main one. */
  zone: DocZone | readonly DocZone[];
  /** What a screen reader hears: "Drawing of an invoice with the top right corner marked". */
  label: string;
}

type Box = readonly [x: number, y: number, w: number, h: number];

/** Where each zone sits on each sketch, in the sketch's own units. */
const ZONES: Record<PaperKind, Record<DocZone, Box>> = {
  invoice: {
    "top-left": [6, 6, 52, 26], "top-right": [64, 6, 50, 30], "header-centre": [30, 36, 60, 12], table: [6, 52, 108, 56],
    "bottom-right": [60, 110, 54, 30], footer: [6, 142, 108, 13], "right-margin": [92, 52, 22, 88], "whole-page": [3, 3, 114, 154],
  },
  receipt: {
    "top-left": [6, 6, 36, 20], "top-right": [38, 26, 36, 14], "header-centre": [10, 6, 60, 22], table: [6, 42, 68, 54],
    "bottom-right": [34, 98, 40, 26], footer: [6, 128, 68, 26], "right-margin": [52, 42, 22, 82], "whole-page": [3, 3, 74, 154],
  },
  bank_statement: {
    "top-left": [6, 6, 46, 22], "top-right": [62, 6, 52, 30], "header-centre": [30, 32, 60, 10], table: [6, 44, 108, 18],
    "bottom-right": [60, 126, 54, 18], footer: [6, 146, 108, 10], "right-margin": [90, 44, 24, 100], "whole-page": [3, 3, 114, 154],
  },
};

const ink = (x: number, y: number, w: number, h = 3, strong = false) => <rect key={`${x}-${y}-${w}`} className={strong ? styles.sketchInkStrong : styles.sketchInk} x={x} y={y} width={w} height={h} rx={1} />;

/** The grey lines of each paper: a logo, a name, a table, totals. No real text, nothing from any real document. */
function inkFor(paper: PaperKind) {
  if (paper === "receipt") {
    return [
      ink(22, 10, 36, 5, true), ink(18, 18, 44), ink(24, 24, 32),
      ...[46, 54, 62, 70, 78, 86].flatMap((y) => [ink(10, y, 34), ink(56, y, 14)]),
      ink(38, 104, 32, 6, true), ink(38, 114, 24),
      ink(16, 132, 48), ink(20, 140, 40), ink(26, 148, 28),
    ];
  }
  if (paper === "bank_statement") {
    return [
      ink(10, 10, 20, 12, true), ink(34, 12, 14), ink(68, 10, 40), ink(68, 18, 34), ink(68, 26, 28), ink(36, 35, 48),
      ink(10, 48, 98, 4, true),
      ...[58, 66, 74, 82, 90, 98, 106, 114, 122, 130, 138].flatMap((y) => [ink(10, y, 14), ink(28, y, 44), ink(78, y, 10), ink(94, y, 16)]),
      ink(10, 149, 60),
    ];
  }
  return [
    ink(10, 10, 16, 16, true), ink(30, 12, 24, 4, true), ink(30, 20, 20), ink(70, 10, 40), ink(70, 18, 30), ink(70, 26, 34),
    ink(36, 40, 48, 4, true),
    ink(10, 56, 100, 4, true), ...[66, 74, 82, 90, 98].flatMap((y) => [ink(10, y, 56), ink(94, y, 16)]),
    ink(66, 114, 22), ink(94, 114, 16), ink(66, 122, 22), ink(94, 122, 16), ink(66, 131, 22, 5, true), ink(92, 131, 18, 5, true),
    ink(10, 146, 100),
  ];
}

/** A schematic drawing of the paper with the zone where a detail usually is marked. Light, no image to download. */
export function PaperSketch({ paper, zone, label }: PaperSketchProps) {
  const zones = typeof zone === "string" ? [zone] : zone;
  const width = paper === "receipt" ? 80 : 120;
  return (
    <svg className={styles.sketch} viewBox={`0 0 ${width} 160`} role="img" aria-label={label} focusable="false" data-paper={paper} data-zone={zones.join(" ")}>
      <rect className={styles.sketchPaper} x={1} y={1} width={width - 2} height={158} rx={paper === "receipt" ? 2 : 4} />
      {inkFor(paper)}
      {zones.map((name) => {
        const [x, y, w, h] = ZONES[paper][name];
        return <rect key={name} className={styles.sketchZone} x={x} y={y} width={w} height={h} rx={3} />;
      })}
    </svg>
  );
}
