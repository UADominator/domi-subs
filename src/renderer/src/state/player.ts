/** Times are in milliseconds. */
export const player = {
  el: null as HTMLVideoElement | null,
  fps: 24000 / 1001,
  stopAt: null as number | null,
  /** Its end stops or repeats the playback. Any seek lets it go: the user can leave a loop. */
  watched: null as { start: number; end: number } | null,
  /** Where to continue when the video of an opened episode is ready. */
  resumeAt: 0,

  time(): number { return (this.el?.currentTime ?? 0) * 1000 },
  /** Where the frame on screen begins, in the 10 ms steps of .ass: a line from here is already in the picture. */
  frameStart(): number { return Math.floor((Math.floor((this.time() * this.fps) / 1000 + 0.01) * 100) / this.fps) * 10 },
  seek(ms: number): void {
    this.stopAt = null
    this.watched = null
    if (this.el) this.el.currentTime = Math.max(0, ms / 1000)
  },
  skip(ms: number): void { this.seek(this.time() + ms) },
  /** The first frame that shows a line. The frame at the exact start time usually began before the line. */
  seekInto(ms: number): void { this.seek(ms + 1000 / this.fps) },
  toggle(): void {
    this.stopAt = null
    if (!this.el) return
    if (this.el.paused) void this.el.play()
    else this.el.pause()
  },
  playFrom(start: number): void {
    this.seekInto(start)
    void this.el?.play()
  },
  playRange(start: number, end: number): void {
    this.seek(start)
    this.stopAt = end
    void this.el?.play()
  },
  step(frames: number): void {
    this.el?.pause()
    this.seek(this.time() + (frames * 1000) / this.fps)
  }
}
