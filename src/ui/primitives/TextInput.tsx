import { forwardRef } from "react";
import type { InputHTMLAttributes } from "react";

export const TextInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "className">>(function TextInput({ type = "text", ...rest }, ref) {
  return <input {...rest} ref={ref} type={type} className="lh-input" />;
});
