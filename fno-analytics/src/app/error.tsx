"use client";
import { useEffect } from "react";

export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";
  return (
    <div role="alert" className="panel p-6 max-w-xl mx-auto mt-10 flex flex-col gap-3">
      <h2 className="text-[15px] font-semibold text-down">This view hit an unexpected error</h2>
      <p className="text-[12.5px] text-muted">
        The rest of the terminal still works. Retrying re-renders this view with fresh data; if it keeps failing, switch symbol or expiry from the header.
      </p>
      {digest && <p className="mono text-[11px] text-muted">Reference: {digest}</p>}
      <div className="flex gap-2">
        <button className="btn btn-accent" onClick={() => retry()}>Try again</button>
        <a className="btn" href="/builder">Open the strategy builder</a>
      </div>
    </div>
  );
}
