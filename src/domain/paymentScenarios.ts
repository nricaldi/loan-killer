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
  oneTime: PaymentScenario
  oneTimeComparison: OneTimePaymentComparison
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

  const sharedNoRollOneTimePortfolio = request.oneTimeCents > 0 && !effectiveRoll
    ? materializeRecurringProjection(loans, {
        extraMonthlyCents: 0,
        extraPayments: oneTimeTargeted,
        policy: 'highest-rate',
        rollFreedMinimums: false,
        calendar,
      })!.portfolio
    : baseline
  const sharedNoRollOneTimeComparison = request.oneTimeCents > 0 && effectiveRoll
    ? null
    : buildOneTimeComparisonFromPlan(baseline, sharedNoRollOneTimePortfolio, oneTimePlan, request.loanId)
  const sharedNoRollOneTimeScenario = request.oneTimeCents > 0 && effectiveRoll
    ? null
    : buildPaymentScenario('one-time', 'One-time only', sharedNoRollOneTimePortfolio, baseline)

  const strategies: StrategyProjection[] = (['highest-rate', 'smallest-balance'] as const).map((choice) => {
    const oneTimePortfolio = request.oneTimeCents > 0 && effectiveRoll
      ? materializeRecurringProjection(loans, {
          extraMonthlyCents: 0,
          extraPayments: oneTimeTargeted,
          policy: choice,
          rollFreedMinimums: true,
          calendar,
        })!.portfolio
      : sharedNoRollOneTimePortfolio
    const oneTimeComparison = sharedNoRollOneTimeComparison
      ?? buildOneTimeComparisonFromPlan(baseline, oneTimePortfolio, oneTimePlan, request.loanId)
    const oneTimeScenario = sharedNoRollOneTimeScenario
      ?? buildPaymentScenario('one-time', 'One-time only', oneTimePortfolio, baseline)
    const monthly = monthlyCache.get(choice) ?? project(undefined, choice)
    if (!monthly) throw new Error('Add a loan before comparing payments.')
    monthlyCache.set(choice, monthly)
    const combined = request.extraMonthlyCents === 0
      ? oneTimePortfolio
      : request.oneTimeCents === 0
        ? monthly
        : project(oneTimeTargeted.length ? oneTimeTargeted : undefined, choice)
    if (!combined) throw new Error('Add a loan before comparing payments.')
    return {
      strategy: choice,
      label: strategyNames[choice],
      oneTime: oneTimeScenario,
      oneTimeComparison,
      monthly: buildPaymentScenario('monthly', 'Extra monthly only', monthly, baseline),
      combined: buildPaymentScenario('combined', 'One-time + monthly', combined, baseline),
    }
  })
  const chosen = strategies.find((projection) => projection.strategy === strategy)
  if (!chosen) throw new Error('Missing chosen strategy.')
  return {
    request: { ...request, strategy },
    oneTime: chosen.oneTimeComparison,
    oneTimePlan,
    monthlyBudgetCents: baseline.monthlyPaymentCents + request.extraMonthlyCents,
    recurringStartDate: start,
    strategies,
    scenarios: [
      buildPaymentScenario('minimum', 'Minimum only', baseline, baseline),
      chosen.oneTime,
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
    oneTime: chosen.oneTimeComparison,
    scenarios: result.scenarios.map((plan) =>
      plan.id === 'one-time'
        ? chosen.oneTime
        : plan.id === 'monthly'
          ? chosen.monthly
          : plan.id === 'combined'
            ? chosen.combined
            : plan,
    ),
  }
}
