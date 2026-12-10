"use client";

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  void error;
  return (
    <html lang="en">
      <body style={{ background: "#0a0e17", color: "#e2e8f0", fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <title>F&amp;O Research Terminal: error</title>
        <div role="alert" style={{ maxWidth: 460, padding: 24, border: "1px solid #253047", borderRadius: 10, background: "#0f1522" }}>
          <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>The terminal failed to load</h2>
          <p style={{ margin: "0 0 16px", fontSize: 13, color: "#94a3b8" }}>An unexpected error stopped the page from rendering. Try again, or reload the page.</p>
          <button onClick={() => retry()} style={{ background: "#38bdf8", color: "#04121f", border: 0, borderRadius: 6, padding: "6px 14px", fontWeight: 600, cursor: "pointer" }}>Try again</button>
        </div>
      </body>
    </html>
  );
}
