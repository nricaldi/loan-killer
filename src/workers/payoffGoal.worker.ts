import { monthlyExtraForGoal, type PayoffGoalOutcome, type PayoffGoalRequest } from '../domain/payoffGoal'
import type { LoanRecord } from '../domain/portfolio'

export type PayoffGoalWorkerResponse =
  | { result: PayoffGoalOutcome }
  | { error: string }

self.onmessage = (event: MessageEvent<{ loans: LoanRecord[]; request: PayoffGoalRequest }>) => {
  try {
    self.postMessage({ result: monthlyExtraForGoal(event.data.loans, event.data.request) } satisfies PayoffGoalWorkerResponse)
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Could not calculate this goal.',
    } satisfies PayoffGoalWorkerResponse)
  }
}
