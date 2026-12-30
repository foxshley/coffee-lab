import assert from 'node:assert/strict';
import test from 'node:test';
import { PlaybackClock } from './playback';

test('replay advances by model speed, pauses, seeks, and restarts at the end', () => {
  const clock = new PlaybackClock(30);
  clock.play(1000);
  assert.equal(clock.advance(3000), 12);
  clock.pause(3000);
  assert.equal(clock.advance(9000), 12);
  clock.seek(24);
  assert.equal(clock.advance(9000), 24);
  clock.play(9000);
  assert.equal(clock.advance(10_000), 30);
  assert.equal(clock.running, false);
  clock.play(11_000);
  assert.equal(clock.advance(12_000), 6);
});
