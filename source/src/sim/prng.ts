export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = (seed | 0) || 0x6d2b79f5;
  }

  next(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x | 0;
    return (x >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
}

export function seedFromQuery(search: string): number {
  const raw = new URLSearchParams(search).get('seed');
  if (!raw) return 0xa3615;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : [...raw].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), 2166136261);
}
