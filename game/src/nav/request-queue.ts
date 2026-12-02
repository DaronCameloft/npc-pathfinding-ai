export const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
/** Four shared slots. Interactive calls take priority over ambient prefetch. */
export class RequestQueue {
  private count = 0
  private waiting: { priority: number; run: () => void }[] = []
  private starts: number[] = []
  private elapsed: number[] = []
  async run<T>(operation: () => Promise<T>, priority = 1): Promise<T> {
    if (this.count === 4) await new Promise<void>(run => {
      this.waiting.push({ priority, run })
      this.waiting.sort((a, b) => b.priority - a.priority)
    })
    else this.count++
    const start = performance.now()
    this.starts = this.starts.filter(t => start - t < 1000)
    this.starts.push(start)
    try { return await operation() }
    finally {
      this.elapsed.push(performance.now() - start)
      if (this.elapsed.length > 32) this.elapsed.shift()
      const next = this.waiting.shift()
      if (next) next.run()
      else this.count--
    }
  }
  get metrics() {
    return { rate: this.starts.filter(t => performance.now() - t < 1000).length,
      latency: Math.round(this.elapsed.reduce((sum,v) => sum+v,0) / Math.max(1,this.elapsed.length)) }
  }
}
