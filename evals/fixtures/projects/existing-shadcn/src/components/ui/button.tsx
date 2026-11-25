import type { ButtonHTMLAttributes } from "react";

export function Button({ variant = "default", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) {
  return <button data-variant={variant} {...props} />;
}
