import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import type { LoanRecord } from '../domain/portfolio'
import type {
  PaymentRecommendationWorkerRequest,
  PaymentRecommendationWorkerResponse,
} from '../workers/paymentRecommendation.worker'
import { usePaymentComparison, type ComparisonWorkerLike } from './usePaymentComparison'

const loan: LoanRecord = {
  id: 'loan-a', fromExample: false, name: 'Loan A', type: 'unsubsidized',
  principalCents: 100000, accruedInterestCents: 2500, annualRatePercent: 5.5,
  monthlyPaymentCents: 30000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01',
}

class FakeWorker implements ComparisonWorkerLike {
  onmessage: ((event: MessageEvent<PaymentRecommendationWorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  posted: PaymentRecommendationWorkerRequest[] = []
  terminated = false
  postMessage(message: PaymentRecommendationWorkerRequest) {
    this.posted.push(message)
  }
  terminate() {
    this.terminated = true
  }
  respond(response: PaymentRecommendationWorkerResponse) {
    this.onmessage?.({ data: response } as MessageEvent<PaymentRecommendationWorkerResponse>)
  }
  fail() {
    this.onerror?.(new ErrorEvent('error'))
  }
}

function mountComposable(options: Parameters<typeof usePaymentComparison>[0] = {}) {
  let api!: ReturnType<typeof usePaymentComparison>
  const Host = defineComponent({
    setup() {
      api = usePaymentComparison(options)
      return () => null
    },
  })
  const wrapper = mount(Host)
  return { api, wrapper }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('usePaymentComparison', () => {
  it('debounces valid typing by 150ms, flushes immediately on blur/Enter, and coalesces deferred drags', () => {
    const onSuccess = vi.fn()
    const { api, wrapper } = mountComposable({ createWorker: null, debounceMs: 150 })

    api.schedule({
      loans: [loan],
      request: { oneTimeCents: 10000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false },
      onSuccess,
    }, 'debounced')
    expect(api.isUpdating.value).toBe(true)
    expect(onSuccess).not.toHaveBeenCalled()

    vi.advanceTimersByTime(100)
    expect(onSuccess).not.toHaveBeenCalled()

    // Flush (e.g. blur/Enter) runs immediately
    expect(api.flush()).toBe(true)
    expect(api.isUpdating.value).toBe(false)
    expect(onSuccess).toHaveBeenCalledTimes(1)

    // Deferred (dragging) stays pending until flush()
    api.schedule({
      loans: [loan],
      request: { oneTimeCents: 20000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false },
      onSuccess,
    }, 'deferred')
    vi.advanceTimersByTime(1000)
    expect(api.isUpdating.value).toBe(true)
    expect(onSuccess).toHaveBeenCalledTimes(1)
    api.flush()
    expect(api.isUpdating.value).toBe(false)
    expect(onSuccess).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('ignores out-of-order and canceled worker responses and terminates superseded busy workers', () => {
    const workers: FakeWorker[] = []
    const { api, wrapper } = mountComposable({
      createWorker: () => {
        const w = new FakeWorker()
        workers.push(w)
        return w
      },
    })

    const firstDone = vi.fn()
    const secondDone = vi.fn()
    const req1 = { oneTimeCents: 10000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }
    const req2 = { oneTimeCents: 20000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }

    api.schedule({ loans: [loan], request: req1, onSuccess: firstDone }, 'immediate')
    expect(workers).toHaveLength(1)
    expect(api.isUpdating.value).toBe(true)

    // Second immediate request while first is busy terminates worker 1 and spawns worker 2
    api.schedule({ loans: [loan], request: req2, onSuccess: secondDone }, 'immediate')
    expect(workers[0]!.terminated).toBe(true)
    expect(workers).toHaveLength(2)

    const rec1 = recommendPayments([loan], req1)
    const rec2 = recommendPayments([loan], req2)

    // Reversed stale response with old generation is ignored
    workers[1]!.respond({ generation: workers[0]!.posted[0]!.generation, recommendations: rec1 })
    expect(firstDone).not.toHaveBeenCalled()
    expect(secondDone).not.toHaveBeenCalled()
    expect(api.isUpdating.value).toBe(true)

    // Matching generation resolves cleanly
    workers[1]!.respond({ generation: workers[1]!.posted[0]!.generation, recommendations: rec2 })
    expect(secondDone).toHaveBeenCalledWith(rec2)
    expect(api.isUpdating.value).toBe(false)

    // Cancel prevents a late response from resurrecting stale state
    const thirdDone = vi.fn()
    api.schedule({ loans: [loan], request: req1, onSuccess: thirdDone }, 'immediate')
    const gen3 = workers[1]!.posted.at(-1)!.generation
    api.cancel()
    expect(api.isUpdating.value).toBe(false)
    workers[1]!.respond({ generation: gen3, recommendations: rec1 })
    expect(thirdDone).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('falls back to main-thread recommendation if the worker errors', () => {
    const workers: FakeWorker[] = []
    const { api, wrapper } = mountComposable({
      createWorker: () => {
        const w = new FakeWorker()
        workers.push(w)
        return w
      },
    })
    const onSuccess = vi.fn()
    api.schedule({
      loans: [loan],
      request: { oneTimeCents: 15000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false },
      onSuccess,
    }, 'immediate')
    workers[0]!.fail()
    expect(workers[0]!.terminated).toBe(true)
    expect(api.isUpdating.value).toBe(false)
    expect(onSuccess).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('does not cancel a yielded cooperative fallback slice when flush() is called without a deferred job (S1)', () => {
    const loans20: LoanRecord[] = Array.from({ length: 12 }, (_, i) => ({
      ...loan,
      id: `loan-${i + 1}`,
      name: `Loan ${i + 1}`,
      principalCents: 200_000 + i * 25_000,
      annualRatePercent: 4 + (i % 5),
      monthlyPaymentCents: 5_000,
      nextPaymentDate: `2025-02-${String((i % 20) + 1).padStart(2, '0')}`,
    }))
    let now = 0
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
      now += 15 // force cooperative yield on the very first candidate slice
      return now
    })
    try {
      const onSuccess = vi.fn()
      const { api, wrapper } = mountComposable({ createWorker: null, debounceMs: 150 })
      api.schedule({
        loans: loans20,
        request: { oneTimeCents: 50_000, extraMonthlyCents: 10_000, date: '2025-01-01', rollFreedMinimums: true },
        onSuccess,
      }, 'immediate')
      expect(api.isUpdating.value).toBe(true)
      expect(onSuccess).not.toHaveBeenCalled()

      // Calling flush() on blur while fallback slice is queued must NOT kill the slice!
      expect(api.flush()).toBe(false)
      vi.runAllTimers()
      expect(api.isUpdating.value).toBe(false)
      expect(onSuccess).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    } finally {
      perfSpy.mockRestore()
    }
  })
})
