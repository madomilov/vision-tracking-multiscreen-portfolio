// One Euro filter: steady when you hold still, quick when you move.
export class Smooth {
  constructor(minCutoff, beta) { this.min = minCutoff; this.beta = beta; this.x = null; this.dx = 0; }
  next(x, dt) {
    if (this.x === null) { this.x = x; return x; }
    const a = (cut) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
    this.dx += a(1) * ((x - this.x) / dt - this.dx);
    this.x += a(this.min + this.beta * Math.abs(this.dx)) * (x - this.x);
    return this.x;
  }
}
