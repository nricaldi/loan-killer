import { monthlyExtraForGoal, type PayoffGoalOutcome, type PayoffGoalRequest } from '../domain/payoffGoal'
import type { LoanRecord } from '../domain/portfolio'

export interface PayoffGoalWorkerRequest {
  readonly generation: number
  readonly loans: LoanRecord[]
  readonly request: PayoffGoalRequest
}

export type PayoffGoalWorkerResponse =
  | { readonly generation: number; readonly result: PayoffGoalOutcome }
  | { readonly generation: number; readonly error: string }

self.onmessage = (event: MessageEvent<PayoffGoalWorkerRequest>) => {
  const { generation, loans, request } = event.data
  try {
    self.postMessage({
      generation,
      result: monthlyExtraForGoal(loans, request),
    } satisfies PayoffGoalWorkerResponse)
  } catch (error) {
    self.postMessage({
      generation,
      error: error instanceof Error ? error.message : 'Could not calculate this goal.',
    } satisfies PayoffGoalWorkerResponse)
  }
}
