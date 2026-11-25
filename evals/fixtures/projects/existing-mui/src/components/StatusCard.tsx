import type { ReactNode } from "react";

export type StatusCardProps = {
  title: string;
  status?: string;
  children?: ReactNode;
};

export function StatusCard({ title, status, children }: StatusCardProps) {
  return (
    <section data-status={status}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
