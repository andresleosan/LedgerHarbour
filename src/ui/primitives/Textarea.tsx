import { forwardRef } from "react";
import type { TextareaHTMLAttributes } from "react";

export const Textarea = forwardRef<HTMLTextAreaElement, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className">>(function Textarea(props, ref) {
  return <textarea {...props} ref={ref} className="lh-input" />;
});
