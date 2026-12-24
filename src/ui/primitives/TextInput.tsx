import { forwardRef } from "react";
import type { InputHTMLAttributes } from "react";

export const TextInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "className">>(function TextInput({ type = "text", ...rest }, ref) {
  // Safari on a computer has no month box: it is a plain one there, and only there is this seen.
  return <input placeholder={type === "month" ? "2026-11" : undefined} {...rest} ref={ref} type={type} className="lh-input" />;
});
