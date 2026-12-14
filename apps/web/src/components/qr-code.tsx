import { encode } from 'uqr';

/** Black on white in any theme, with the empty edge scanners need. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, data } = encode(text, { border: 4 });
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="h-48 w-48 rounded-md bg-white ring-1 ring-slate-200">
      <path d={path} fill="#000" />
    </svg>
  );
}
