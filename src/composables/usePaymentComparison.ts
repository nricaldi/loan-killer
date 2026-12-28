import { onBeforeUnmount, ref } from 'vue'
import { recommendPaymentsSearch, type PaymentRecommendations } from '../domain/paymentRecommendations'
import type { LoanRecord } from '../domain/portfolio'
import type {
  PaymentRecommendationWorkerRequest,
  PaymentRecommendationWorkerResponse,
} from '../workers/paymentRecommendation.worker'

const FALLBACK_SLICE_MS = 12

export interface ComparisonJob {
  loans: LoanRecord[]
  request: PaymentRecommendationWorkerRequest['request']
  onSuccess: (recommendations: PaymentRecommendations) => void
  onError?: (message: string) => void
}

export type ComparisonScheduleMode = 'immediate' | 'debounced' | 'deferred'

export interface ComparisonWorkerLike {
  onmessage: ((event: MessageEvent<PaymentRecommendationWorkerResponse>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  postMessage: (message: PaymentRecommendationWorkerRequest) => void
  terminate: () => void
}

export interface UsePaymentComparisonOptions {
  debounceMs?: number
  createWorker?: (() => ComparisonWorkerLike) | null
}

function defaultCreateWorker(): ComparisonWorkerLike | null {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('../workers/paymentRecommendation.worker.ts', import.meta.url), { type: 'module' })
}

export function usePaymentComparison(options: UsePaymentComparisonOptions = {}) {
  const debounceMs = options.debounceMs ?? 150
  const workerFactory = options.createWorker === undefined ? defaultCreateWorker : options.createWorker
  const isUpdating = ref(false)

  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined
  let deferredJob: ComparisonJob | null = null
  let worker: ComparisonWorkerLike | null = null
  let workerBusy = false

  function terminateWorker() {
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.terminate()
      worker = null
    }
    workerBusy = false
  }

  function clearPendingTimer() {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer)
      fallbackTimer = undefined
    }
  }

  // Cooperative main-thread fallback: completes tiny portfolios in the first
  // slice while yielding via setTimeout(0) on larger workloads so UI stays responsive.
  function runFallback(job: ComparisonJob, requestGeneration: number) {
    if (requestGeneration !== generation) return
    let search: Generator<void, PaymentRecommendations>
    try {
      search = recommendPaymentsSearch(job.loans, job.request)
    } catch (error) {
      isUpdating.value = false
      job.onError?.(error instanceof Error ? error.message : 'Could not calculate this recommendation.')
      return
    }

    const stepSlice = () => {
      if (requestGeneration !== generation) return
      const sliceStart = typeof performance !== 'undefined' ? performance.now() : Date.now()
      try {
        while (requestGeneration === generation) {
          const step = search.next()
          if (step.done) {
            isUpdating.value = false
            job.onSuccess(step.value)
            return
          }
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
          if (now - sliceStart >= FALLBACK_SLICE_MS) {
            isUpdating.value = true
            fallbackTimer = setTimeout(() => {
              fallbackTimer = undefined
              stepSlice()
            }, 0)
            return
          }
        }
      } catch (error) {
        isUpdating.value = false
        job.onError?.(error instanceof Error ? error.message : 'Could not calculate this recommendation.')
      }
    }

    stepSlice()
  }

  function dispatch(job: ComparisonJob) {
    clearPendingTimer()
    deferredJob = null
    const requestGeneration = ++generation

    if (workerBusy) {
      // Avoid queuing obsolete expensive jobs behind an in-flight worker computation.
      terminateWorker()
    }

    let instance: ComparisonWorkerLike | null = worker
    if (!instance && workerFactory) {
      try {
        instance = workerFactory()
        worker = instance
      } catch {
        instance = null
      }
    }

    if (!instance) {
      runFallback(job, requestGeneration)
      return
    }

    isUpdating.value = true
    workerBusy = true

    instance.onmessage = (event: MessageEvent<PaymentRecommendationWorkerResponse>) => {
      const data = event.data
      if (data.generation !== generation) return
      workerBusy = false
      isUpdating.value = false
      if (data.recommendations) job.onSuccess(data.recommendations)
      else job.onError?.(data.error ?? 'Could not calculate this recommendation.')
    }

    instance.onerror = (event: ErrorEvent) => {
      event.preventDefault()
      if (worker === instance) terminateWorker()
      if (requestGeneration !== generation) return
      runFallback(job, requestGeneration)
    }

    try {
      instance.postMessage({
        generation: requestGeneration,
        loans: job.loans,
        request: job.request,
      })
    } catch {
      if (worker === instance) terminateWorker()
      runFallback(job, requestGeneration)
    }
  }

  function schedule(job: ComparisonJob, mode: ComparisonScheduleMode = 'immediate') {
    clearPendingTimer()
    if (mode === 'immediate') {
      dispatch(job)
      return
    }
    if (workerBusy) {
      terminateWorker()
    }
    generation++
    deferredJob = job
    isUpdating.value = true
    if (mode === 'debounced') {
      const pendingGeneration = generation
      timer = setTimeout(() => {
        timer = undefined
        if (pendingGeneration !== generation || !deferredJob) return
        const nextJob = deferredJob
        deferredJob = null
        dispatch(nextJob)
      }, debounceMs)
    }
  }

  function flush() {
    clearPendingTimer()
    if (!deferredJob) return false
    const nextJob = deferredJob
    deferredJob = null
    dispatch(nextJob)
    return true
  }

  function cancel() {
    generation++
    clearPendingTimer()
    deferredJob = null
    if (workerBusy) terminateWorker()
    isUpdating.value = false
  }

  function dispose() {
    cancel()
    terminateWorker()
  }

  onBeforeUnmount(dispose)

  return {
    isUpdating,
    schedule,
    flush,
    cancel,
    dispose,
  }
}
