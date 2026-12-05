import { useMemo } from "react";
import { encodeQR } from "./qr";

/** Crisp SVG QR code: one path, 4-module quiet zone, scales to any size. */
export default function QRCode({ value, className }: { value: string; className?: string }) {
  const { d, n } = useMemo(() => {
    const m = encodeQR(value);
    const q = 4;
    let path = "";
    m.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) path += `M${x + q} ${y + q}h1v1h-1z`;
      }),
    );
    return { d: path, n: m.length + q * 2 };
  }, [value]);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} className={className} shapeRendering="crispEdges" role="img" aria-label={`QR code for ${value}`}>
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#08090a" />
    </svg>
  );
}
