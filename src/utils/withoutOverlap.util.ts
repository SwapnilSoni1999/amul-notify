// This guard is process-local; the tracker runs in one bot process.
export const withoutOverlap = (run: () => Promise<void>) => {
  let running = false

  return async (): Promise<void> => {
    if (running) return
    running = true

    try {
      await run()
    } finally {
      running = false
    }
  }
}
