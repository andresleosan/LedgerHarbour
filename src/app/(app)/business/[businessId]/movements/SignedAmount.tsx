import type { messages } from "@/i18n/config";
import { formatMoney } from "@/ui/format";

import { fill } from "./movements-shared";
import styles from "./movements.module.css";

/** The amount with its sign in words: "-£9.50 sale". For a screen reader, a dialog or a label. */
export const signedText = (pence: number, copy: Pick<(typeof messages)["en"]["movements"], "amountIn" | "amountOut">) =>
  fill(pence < 0 ? copy.amountOut : copy.amountIn, { amount: formatMoney(Math.abs(pence)) });

/** What the eye needs is the sign and the colour; «entra» and «sale» stay for a screen reader. */
export function SignedAmount({ pence, copy }: { pence: number; copy: Pick<(typeof messages)["en"]["movements"], "amountIn" | "amountOut"> }) {
  const amount = formatMoney(Math.abs(pence));
  const [sign, word] = (pence < 0 ? copy.amountOut : copy.amountIn).split("{amount}");
  return <span className={pence < 0 ? styles.signed : `${styles.signed} ${styles.in}`}>{sign}{amount}<span className="sr-only">{word}</span></span>;
}
