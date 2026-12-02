export type Path = ((t: number) => [number, number, number]) & { ms: number };

export function zoomPath(a: [number, number, number], b: [number, number, number]): Path {
  const [x0, y0, w0] = a, [x1, y1, w1] = b, dx = x1 - x0, dy = y1 - y0, d2 = dx * dx + dy * dy, R = Math.SQRT2;
  let S: number, f: (t: number) => [number, number, number];
  if (d2 < 1e-6) {
    S = Math.log(w1 / w0) / R;
    f = (t) => [x0 + t * dx, y0 + t * dy, w0 * Math.exp(R * t * S)];
  } else {
    const d = Math.sqrt(d2), b0 = (w1 * w1 - w0 * w0 + 4 * d2) / (4 * w0 * d), b1 = (w1 * w1 - w0 * w0 - 4 * d2) / (4 * w1 * d);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1), c0 = Math.cosh(r0), s0 = Math.sinh(r0);
    S = (r1 - r0) / R;
    f = (t) => {
      const r = R * t * S + r0, u = (w0 / (2 * d)) * (c0 * Math.tanh(r) - s0);
      return [x0 + u * dx, y0 + u * dy, (w0 * c0) / Math.cosh(r)];
    };
  }
  return Object.assign(f, { ms: Math.min(1500, Math.max(500, Math.abs(S) * 650)) });
}

export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
