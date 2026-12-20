import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function BackToHomeLink() {
  return (
    <Link
      href="/"
      prefetch={false}
      data-print-hide="true"
      className="group mb-4 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] px-3 text-xs font-medium text-[var(--vc-text-secondary)] transition-colors duration-150 hover:border-[var(--vc-border-strong)] hover:text-[var(--vc-accent)]"
    >
      <ArrowLeft
        className="size-3.5 transition-transform duration-150 group-hover:-translate-x-0.5"
        strokeWidth={1.6}
        aria-hidden="true"
      />
      <span>Back to home</span>
    </Link>
  );
}
