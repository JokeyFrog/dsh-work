// Preserve the five role silhouettes; finer details use the 96×104 drawing grid.
export function PixelAgent({ kind }: { kind: string }) {
  return <svg className="pixel-agent" viewBox="0 0 96 104" shapeRendering="crispEdges" aria-hidden="true">
    <path className="pixel-shadow" d="M20 94h58v4H20z" />
    <g className="pixel-body" fill="var(--pixel-coat)">
      <g transform="translate(3 2) scale(2.5)">
      {kind === "sync" && <>
        <path className="pixel-motion" d="M24 3h6v2h3v3h2v6h-2V9h-3V6h-6zM23 9h4v2h3v4h-2v-2h-2v-2h-3z" />
        <path d="M3 12h4v4h4v4h5v3h6v3h5v3h-6v3h5v3H9v-3h6v-5H9v-3H6v-5H3zM15 18h3v-4h3v-3h4v5h-5v4h-5z" />
        <path className="pixel-highlight" d="M8 16h4v4h5v3h6v2h-8v-3h-5v-3H8z" />
      </>}
      {kind === "triage" && <>
        <path d="M4 6h4v3h4v2h12V9h4V6h4v22h-3v4h-6v3h-4v-3h-3v3h-4v-3H7v-4H4z" />
        <path className="pixel-face" d="M7 14h9v2h4v-2h9v9h-4v2h-4v-3h-6v3h-4v-2H7z" />
        <path className="pixel-eyes" d="M10 16h4v5h-4zM23 16h4v5h-4z" />
        <path className="pixel-accent" d="M16 20h5v3h-2v2h-2v-2h-1zM10 28h4v2h-4zM22 28h4v2h-4z" />
      </>}
      {kind === "confirm" && <>
        {/* Flat creeping foot, raised head and two eye stalks seen from the side. */}
        <path d="M0 32h4v-2h13v-2h5v-4h3v-5h2v-4h-2v-4h2v3h2v6h1v-5h2V9h2v7h-2v4h2v2h2v4h-2v2h-4v3h-3v2h-5v2H5v-1H0z" />
        <path className="pixel-highlight" d="M4 32h16v-2h4v-3h3v-4h2v4h-1v3h-3v2h-4v1H4z" />
        <path className="pixel-face" d="M23 7h5v5h-5zM30 4h5v6h-5z" />
        <path fill="#24392f" d="M24 8h3v3h-3zM32 5h3v4h-3zM32 25h2v1h-2z" />
        {/* A single unbroken coil preserves the recognizable snail shell. */}
        <path className="pixel-accent" d="M8 8h9v2h4v3h2v4h1v7h-2v4h-3v2H7v-2H4v-3H2V15h2v-4h4z" />
        <path fill="none" stroke="#86452e" strokeWidth="2" d="M22 24v-8h-2v-3h-4v-2H9v2H6v4H5v6h2v3h4v1h5v-2h3v-7h-2v-2h-6v2H9v4h3v1h3v-3h-2" />
      </>}
      {kind === "execute" && <>
        <path d="M3 26h22v2h3v6h-3v2H4v-2H1v-6h2zM5 13h4V9h11v4h3v12H5z" />
        <path className="pixel-accent" d="M3 12h19v3H3zM20 15h4v-5h3V6h5v3h-3v5h-3v6h-6z" />
        <path className="pixel-motion" d="M29 8h3v10h3v5h-4v2h-5v-4h4v-3h-1z" />
        <path className="pixel-face" d="M8 17h11v6H8zM5 29h18v3H5z" />
        <path className="pixel-eyes" d="M10 18h2v3h-2zM15 18h2v3h-2z" />
        <path d="M8 29h3v3H8zM17 29h3v3h-3z" />
      </>}
      {kind === "feedback" && <>
        <path d="M2 15h5v3h5v-3h5v-4h3V8h9v3h3v8h-3v4h-3v4h-5v3H9v-3H6v-4H2z" />
        <path className="pixel-accent" d="M30 13h5v3h-5zM10 31h3v3H8v-2h2zM18 30h3v4h-5v-2h2z" />
        <path className="pixel-face" d="M21 12h6v6h-6zM18 21h13v9H18z" />
        <path className="pixel-eyes" d="M24 13h3v3h-3z" /><path d="M19 22h3v2h5v-2h3v2h-2v2h-7v-2h-2z" />
        <path className="pixel-motion pixel-highlight" d="M4 12h4v3h5v3h5v5h-5v-2H9v-3H6v-3H4z" />
      </>}
      </g>
      {kind === "sync" && <>
        <path className="pixel-detail-light" d="M20 44h6v2h-6zM27 52h8v2h-8zM38 59h12v2H38zM28 85h28v2H28zM49 39h4v2h-4z" />
        <path className="pixel-detail-ink" d="M24 50h2v5h-2zM31 57h2v5h-2zM40 64h2v4h-2zM46 72h4v8h-4zM34 89h2v2h-2zM58 89h2v2h-2z" />
      </>}
      {kind === "triage" && <>
        <path className="pixel-detail-light" d="M18 24h4v2h-4zM74 24h4v2h-4zM28 44h2v2h-2zM60 44h2v2h-2zM23 63h4v2h-4zM69 63h4v2h-4z" />
        <path className="pixel-highlight" d="M28 69h3v3h-3zM38 73h3v3h-3zM48 69h3v3h-3zM58 73h3v3h-3zM68 69h3v3h-3z" />
        <path className="pixel-detail-ink" d="M17 49h2v12h-2zM79 49h2v12h-2zM35 81h4v2h-4zM56 81h4v2h-4z" />
      </>}
      {kind === "confirm" && <>
        <path className="pixel-detail-light" d="M25 24h18v2H25zM19 29h6v2h-6zM14 36h2v10h-2zM13 79h26v2H13zM63 21h2v2h-2zM83 14h2v2h-2z" />
        <path className="pixel-detail-ink" d="M22 83h2v2h-2zM32 83h2v2h-2zM42 82h2v2h-2zM52 80h2v2h-2zM67 72h4v2h-4z" />
      </>}
      {kind === "execute" && <>
        <path className="pixel-detail-light" d="M26 46h18v2H26zM25 49h2v8h-2zM19 38h32v2H19zM61 33h2v12h-2zM78 19h4v2h-4z" />
        <path className="pixel-detail-ink" d="M13 84h4v2h-4zM25 84h4v2h-4zM38 84h4v2h-4zM51 84h4v2h-4zM63 84h4v2h-4zM19 66h32v2H19z" />
        <path className="pixel-highlight" d="M18 63h4v2h-4zM45 63h4v2h-4zM57 42h3v3h-3z" />
      </>}
      {kind === "feedback" && <>
        <path className="pixel-detail-light" d="M57 27h14v2H57zM66 36h2v2h-2zM53 69h4v2h-4zM61 74h14v2H61zM25 63h4v2h-4zM31 68h4v2h-4z" />
        <path className="pixel-highlight" d="M19 51h4v2h-4zM27 58h4v2h-4zM37 63h4v2h-4zM14 45h4v2h-4z" />
        <path className="pixel-accent" d="M73 58h5v5h-5z" />
      </>}
    </g>
  </svg>;
}
