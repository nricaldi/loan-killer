import { daysBetween } from './dates'
import {
  allocateOneTimeSpillover,
  buildOneTimeComparisonFromPlan,
  oneTimePaymentAvailability,
  planToTargetedPayments,
  type OneTimePaymentComparison,
  type OneTimePaymentPlan,
  type PayoffSavings,
} from './oneTimePayment'
import { projectPortfolio, type LoanRecord, type PortfolioProjection } from './portfolio'
import {
  createRecurringPaymentProjector,
  materializeRecurringProjection,
  recurringStartDate,
  strategyNames,
  validateRepaymentStrategy,
  type PreparedCalendar,
  type RecurringPolicy,
  type RepaymentStrategy,
} from './recurringPayments'

export type ScenarioId = 'minimum' | 'one-time' | 'monthly' | 'combined'
export type ExtraScenarioId = Exclude<ScenarioId, 'minimum'>

export interface PaymentScenario {
  id: ScenarioId
  label: string
  portfolio: PortfolioProjection
  savings: PayoffSavings | null
}

export interface PaymentScenarioRequest {
  loanId: string
  oneTimeCents: number
  extraMonthlyCents: number
  date: string
  rollFreedMinimums?: boolean
  strategy?: RepaymentStrategy
  recurringPolicy?: RecurringPolicy
}

export interface StrategyProjection {
  strategy: RepaymentStrategy
  label: string
  monthly: PaymentScenario
  combined: PaymentScenario
}

export interface PaymentScenarios {
  request: PaymentScenarioRequest & { strategy: RepaymentStrategy }
  oneTime: OneTimePaymentComparison
  oneTimePlan?: OneTimePaymentPlan
  scenarios: PaymentScenario[]
  monthlyBudgetCents: number
  recurringStartDate: string
  strategies: StrategyProjection[]
}

export function buildPaymentScenario(
  id: ScenarioId,
  label: string,
  portfolio: PortfolioProjection,
  baseline: PortfolioProjection,
): PaymentScenario {
  const baseProj = baseline.projection
  const proj = portfolio.projection
  return {
    id,
    label,
    portfolio,
    savings: baseProj.status === 'paid-off' && proj.status === 'paid-off'
      ? {
          interestCents: baseProj.remainingInterestCents - proj.remainingInterestCents,
          days: daysBetween(proj.payoffDate, baseProj.payoffDate),
        }
      : null,
  }
}

export function comparePaymentScenarios(loans: readonly LoanRecord[], request: PaymentScenarioRequest): PaymentScenarios {
  return createPaymentScenarioComparer(loans, {
    date: request.date,
    extraMonthlyCents: request.extraMonthlyCents,
    rollFreedMinimums: request.rollFreedMinimums,
  })(request)
}

export function createPaymentScenarioComparer(
  loans: readonly LoanRecord[],
  shared: {
    date: string
    extraMonthlyCents: number
    rollFreedMinimums?: boolean
    calendar?: () => PreparedCalendar
  },
) {
  const snapshot = loans.map((loan) => ({ ...loan }))
  const { calendar, ...captured } = { ...shared }
  const rollFreedMinimums = captured.rollFreedMinimums ?? true
  const project = createRecurringPaymentProjector(snapshot, captured.extraMonthlyCents, rollFreedMinimums, calendar)
  const monthlyCache = new Map<RepaymentStrategy, PortfolioProjection>()
  return (input: { loanId: string; oneTimeCents: number; strategy?: RepaymentStrategy }): PaymentScenarios => {
    const request = { ...input, ...captured, rollFreedMinimums }
    return compareWithProjector(snapshot, request, project, monthlyCache, calendar)
  }
}

function compareWithProjector(
  loans: readonly LoanRecord[],
  request: PaymentScenarioRequest,
  project: ReturnType<typeof createRecurringPaymentProjector>,
  monthlyCache: Map<RepaymentStrategy, PortfolioProjection>,
  calendar?: () => PreparedCalendar,
): PaymentScenarios {
  const strategy = request.strategy ?? 'highest-rate'
  validateRepaymentStrategy(strategy)
  const unavailable = oneTimePaymentAvailability(loans, request.date)
  if (unavailable) throw new Error(unavailable)
  const start = recurringStartDate(loans)
  if (!start) throw new Error('Add a loan before comparing payments.')
  const rollFreed = request.rollFreedMinimums ?? true
  const oneTimePlan = allocateOneTimeSpillover(loans, request.oneTimeCents, request.date, { kind: 'target-loan', loanId: request.loanId })
  const baseline = projectPortfolio(loans)
  if (!baseline) throw new Error('Add a loan before comparing payments.')
  const oneTimeTargeted = planToTargetedPayments(oneTimePlan)
  const effectiveRoll = rollFreed && loans.length > 1

  const oneTimePortfolio = request.oneTimeCents > 0
    ? materializeRecurringProjection(loans, {
        extraMonthlyCents: 0,
        extraPayments: oneTimeTargeted,
        policy: strategy,
        rollFreedMinimums: effectiveRoll,
        calendar,
      })!.portfolio
    : baseline
  const oneTime = buildOneTimeComparisonFromPlan(baseline, oneTimePortfolio, oneTimePlan, request.loanId)

  const strategies: StrategyProjection[] = (['highest-rate', 'smallest-balance'] as const).map((choice) => {
    const monthly = monthlyCache.get(choice) ?? project(undefined, choice)
    if (!monthly) throw new Error('Add a loan before comparing payments.')
    monthlyCache.set(choice, monthly)
    const combined = request.extraMonthlyCents === 0 && !effectiveRoll
      ? oneTimePortfolio
      : request.oneTimeCents === 0
        ? monthly
        : project(oneTimeTargeted.length ? oneTimeTargeted : undefined, choice)
    if (!combined) throw new Error('Add a loan before comparing payments.')
    return {
      strategy: choice,
      label: strategyNames[choice],
      monthly: buildPaymentScenario('monthly', 'Extra monthly only', monthly, oneTime.baseline),
      combined: buildPaymentScenario('combined', 'One-time + monthly', combined, oneTime.baseline),
    }
  })
  const chosen = strategies.find((projection) => projection.strategy === strategy)
  if (!chosen) throw new Error('Missing chosen strategy.')
  return {
    request: { ...request, strategy },
    oneTime,
    oneTimePlan,
    monthlyBudgetCents: oneTime.baseline.monthlyPaymentCents + request.extraMonthlyCents,
    recurringStartDate: start,
    strategies,
    scenarios: [
      buildPaymentScenario('minimum', 'Minimum only', oneTime.baseline, oneTime.baseline),
      buildPaymentScenario('one-time', 'One-time only', oneTimePortfolio, oneTime.baseline),
      chosen.monthly,
      chosen.combined,
    ],
  }
}

export function selectPaymentStrategy(result: PaymentScenarios, strategy: RepaymentStrategy): PaymentScenarios {
  validateRepaymentStrategy(strategy)
  const chosen = result.strategies.find((projection) => projection.strategy === strategy)
  if (!chosen) throw new Error('Missing chosen strategy.')
  return {
    ...result,
    request: { ...result.request, strategy },
    scenarios: result.scenarios.map((plan) => plan.id === 'monthly' ? chosen.monthly : plan.id === 'combined' ? chosen.combined : plan),
  }
}
