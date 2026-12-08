// Shared §7 components: small, token-driven building blocks reused by the
// dashboard, marketplace, landing and Passport pages. Status is never
// conveyed by colour alone — every state also has text and a shape.

/** One dashboard stat: a label, a big value, and an honest sub-line. */
export function MetricCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-2xl font-bold break-words">{value}</p>
      {sub ? <p className="mt-1 text-xs text-faint">{sub}</p> : null}
    </div>
  );
}

/** Dashed empty panel with a message and an optional action link/button. */
export function EmptyState({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong p-8 text-center text-sm text-muted">
      <p>{children}</p>
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/** Inline error panel with a retry action. */
export function ErrorState({
  message,
  onRetry,
  retryLabel = "Retry",
}: {
  message: string;
  onRetry: () => void;
  retryLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-red-200"
    >
      {message}{" "}
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 font-medium underline sm:min-h-0"
      >
        {retryLabel}
      </button>
    </div>
  );
}

/** Loading placeholder card matching the MetricCard / bounty-card shape. */
export function SkeletonCard() {
  return (
    <div
      aria-hidden="true"
      className="animate-pulse rounded-[var(--radius-card)] border border-line bg-surface p-5"
    >
      <div className="h-4 w-1/2 rounded bg-surface-raised" />
      <div className="mt-3 h-6 w-1/3 rounded bg-surface-raised" />
    </div>
  );
}
