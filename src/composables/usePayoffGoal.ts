import { onBeforeUnmount } from 'vue'
import { payoffGoalSearch, type PayoffGoalOutcome, type PayoffGoalRequest } from '../domain/payoffGoal'
import type { LoanRecord } from '../domain/portfolio'
import type { PayoffGoalResult } from '../domain/simulatorState'

const NOT_FOUND_MESSAGE = 'We couldn’t find a monthly amount that reaches this date with your current strategy. Try a later month or another strategy.'
const FALLBACK_SLICE_MS = 12

export interface PayoffGoalJob {
  generation: number
  loans: LoanRecord[]
  request: PayoffGoalRequest
  onResult: (generation: number, result: PayoffGoalResult) => void
  onFailure: (generation: number, message?: string) => void
}

export function usePayoffGoal() {
  let activeGeneration: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let worker: Worker | undefined

  function clearTimer() {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function terminateWorker() {
    if (worker) {
      worker.terminate()
      worker = undefined
    }
  }

  function start(job: PayoffGoalJob) {
    clearTimer()
    activeGeneration = job.generation
    const { generation, loans, request, onResult, onFailure } = job

    function finish(message: { result?: PayoffGoalOutcome | null; error?: string }) {
      if (activeGeneration !== generation) return
      activeGeneration = null
      if (message.result?.status === 'found') {
        onResult(generation, message.result)
      } else if (message.result?.status === 'not-found') {
        onFailure(generation, NOT_FOUND_MESSAGE)
      } else {
        onFailure(generation, message.error)
      }
    }

    let fallbackStarted = false
    async function useFallback() {
      if (activeGeneration !== generation || fallbackStarted) return
      fallbackStarted = true
      terminateWorker()
      try {
        const search = payoffGoalSearch(loans, request)
        while (activeGeneration === generation) {
          const sliceStart = performance.now()
          do {
            const step = search.next()
            if (step.done) {
              finish({ result: step.value })
              return
            }
          } while (activeGeneration === generation && performance.now() - sliceStart < FALLBACK_SLICE_MS)
          if (activeGeneration !== generation) return
          await new Promise(resolve => setTimeout(resolve, 0))
        }
      } catch (error) {
        finish({ error: error instanceof Error ? error.message : 'Could not calculate this goal. Try again.' })
      }
    }

    timer = setTimeout(() => {
      timer = undefined
      if (activeGeneration !== generation) return
      if (typeof Worker === 'undefined') {
        void useFallback()
        return
      }
      try {
        const instance = worker ??= new Worker(new URL('../workers/payoffGoal.worker.ts', import.meta.url), { type: 'module' })
        instance.onmessage = (event: MessageEvent<{ result?: PayoffGoalOutcome | null; error?: string }>) => {
          finish(event.data)
        }
        instance.onerror = (event: ErrorEvent) => {
          event.preventDefault()
          if (worker === instance) terminateWorker()
          void useFallback()
        }
        instance.postMessage({ loans, request })
      } catch {
        void useFallback()
      }
    }, 0)
  }

  function cancel(terminate = false) {
    activeGeneration = null
    clearTimer()
    if (terminate) terminateWorker()
  }

  function dispose() {
    cancel(true)
  }

  onBeforeUnmount(dispose)

  return {
    start,
    cancel,
    dispose,
  }
}
