// Jam pemutaran editor. Waktu disimpan di luar React supaya timeline & pratinjau bisa diperbarui tiap frame tanpa
// merender ulang seluruh halaman; komponen yang butuh angka waktu berlangganan lewat useClockTime.
import { useSyncExternalStore } from 'react';

export class Clock {
  t = 0;
  playing = false;
  total = 0;
  private stalled = false;
  private base = 0;
  private baseNow = 0;
  private raf = 0;
  private subs = new Set<() => void>();

  subscribe = (fn: () => void) => {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  };

  private emit() {
    this.subs.forEach((fn) => fn());
  }

  private rebase() {
    this.base = this.t;
    this.baseNow = performance.now();
  }

  setTotal(total: number) {
    this.total = total;
    if (this.t > total) this.seek(total);
  }

  seek(t: number) {
    this.t = Math.min(Math.max(0, t), this.total);
    this.rebase();
    this.emit();
  }

  play() {
    if (this.total <= 0 || this.playing) return;
    if (this.t >= this.total - 0.03) this.t = 0;
    this.playing = true;
    this.rebase();
    this.emit();
    this.raf = requestAnimationFrame(this.tick);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.emit();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Video sedang memuat: jam ditahan supaya gambar & suara tidak tertinggal. */
  setStalled(v: boolean) {
    if (v === this.stalled) return;
    this.stalled = v;
    this.rebase();
  }

  private tick = (now: number) => {
    if (!this.playing) return;
    if (this.stalled) this.rebase();
    else this.t = this.base + (now - this.baseNow) / 1000;
    if (this.t >= this.total) {
      this.t = this.total;
      this.playing = false;
      this.emit();
      return;
    }
    this.emit();
    this.raf = requestAnimationFrame(this.tick);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.subs.clear();
  }
}

export function useClockTime(clock: Clock): number {
  return useSyncExternalStore(clock.subscribe, () => clock.t);
}

export function useClockPlaying(clock: Clock): boolean {
  return useSyncExternalStore(clock.subscribe, () => clock.playing);
}
