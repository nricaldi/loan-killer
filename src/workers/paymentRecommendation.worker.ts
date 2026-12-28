import type { PlanPreferences } from '../domain/oneTimePayment'
import { recommendPayments, type PaymentRecommendations } from '../domain/paymentRecommendations'
import type { LoanRecord } from '../domain/portfolio'

export interface PaymentRecommendationWorkerRequest {
  generation: number
  loans: LoanRecord[]
  request: {
    oneTimeCents: number
    extraMonthlyCents: number
    date: string
    payoffBy?: string
    rollFreedMinimums?: boolean
    preferences?: PlanPreferences
  }
}

export interface PaymentRecommendationWorkerResponse {
  generation: number
  recommendations?: PaymentRecommendations
  error?: string
}

self.onmessage = (event: MessageEvent<PaymentRecommendationWorkerRequest>) => {
  const { generation, loans, request } = event.data
  try {
    const recommendations = recommendPayments(loans, request)
    self.postMessage({ generation, recommendations } satisfies PaymentRecommendationWorkerResponse)
  } catch (error) {
    self.postMessage({
      generation,
      error: error instanceof Error ? error.message : 'Could not calculate this recommendation.',
    } satisfies PaymentRecommendationWorkerResponse)
  }
}
