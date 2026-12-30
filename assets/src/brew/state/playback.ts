import { REPLAY_SPEED } from '../simulation/replay';

/**
 * Playback uses one monotonic clock. Camera switching and seeking have no
 * effect on a recorded recipe or the solver's duration.
 */
export class PlaybackClock {
  private offset = 0;
  private startedAt: number | null = null;

  constructor(readonly duration: number) {}

  get running() {
    return this.startedAt !== null;
  }

  position(now: number): number {
    const time =
      this.offset + (this.startedAt === null ? 0 : ((now - this.startedAt) * REPLAY_SPEED) / 1000);
    return Math.max(0, Math.min(this.duration, time));
  }

  play(now: number): void {
    if (this.running) return;
    if (this.offset >= this.duration) this.offset = 0;
    this.startedAt = now;
  }

  pause(now: number): void {
    this.offset = this.position(now);
    this.startedAt = null;
  }

  seek(seconds: number): void {
    this.offset = Math.max(0, Math.min(this.duration, seconds));
    this.startedAt = null;
  }

  advance(now: number): number {
    const position = this.position(now);
    if (position >= this.duration) this.pause(now);
    return position;
  }
}
