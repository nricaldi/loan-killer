import { addMonths, dayNumber, effectiveDueDay } from './dates'
import { validateLoan, type Payment, type Projection } from './loan'
import { oneTimePaymentAvailability } from './oneTimePayment'
import {
  projectPortfolio,
  summarizePortfolio,
  validatePortfolio,
  type LoanRecord,
  type PortfolioProjection,
  type TargetedOneTimePayment,
} from './portfolio'

export type RepaymentStrategy = 'highest-rate' | 'smallest-balance'

export type RecurringPolicy =
  | { readonly kind: 'highest-rate' }
  | { readonly kind: 'smallest-balance' }
  | { readonly kind: 'target-loan'; readonly loanId: string }

export const strategyNames: Record<RepaymentStrategy, string> = {
  'highest-rate': 'Highest rate first',
  'smallest-balance': 'Smallest balance first',
}

export function validateRepaymentStrategy(strategy: string): asserts strategy is RepaymentStrategy {
  if (strategy !== 'highest-rate' && strategy !== 'smallest-balance') {
    throw new Error('Choose highest rate first or smallest balance first.')
  }
}

export function toRecurringPolicy(policy: RepaymentStrategy | RecurringPolicy): RecurringPolicy {
  if (typeof policy === 'string') {
    validateRepaymentStrategy(policy)
    return { kind: policy }
  }
  if (policy.kind === 'highest-rate' || policy.kind === 'smallest-balance') return policy
  if (policy.kind === 'target-loan' && typeof policy.loanId === 'string' && policy.loanId.length > 0) return policy
  throw new Error('Choose a valid repayment strategy.')
}

export function recurringPolicyKey(policy: RecurringPolicy): string {
  return policy.kind === 'target-loan' ? `target-loan:${policy.loanId}` : policy.kind
}

export interface CalendarSlot {
  readonly date: string
  readonly dayNum: number
  readonly loans: readonly number[]
  readonly extraMonthly: boolean
}

export interface PreparedCalendar {
  readonly slots: readonly CalendarSlot[]
  readonly loanBalanceDays: readonly number[]
  readonly startDate: string | null
}

export interface RolloverSource {
  readonly loanId: string
  readonly loanName: string
  readonly freedCents: number
  readonly fullMinimumCents: number
  readonly scheduledPaidCents: number
  readonly isPartialFinalMonth: boolean
}

export interface ExtraAllocationItem {
  readonly loanId: string
  readonly loanName: string
  readonly amountCents: number
  readonly paidOff: boolean
}

export interface RecurringExtraEvent {
  readonly date: string
  readonly enteredMonthlyBudgetCents: number
  readonly rolloverSources: readonly RolloverSource[]
  readonly rolloverBudgetCents: number
  readonly totalAvailableCents: number
  readonly appliedCents: number
  readonly appliedRolloverCents: number
  readonly appliedMonthlyExtraCents: number
  readonly unusedRolloverCents: number
  readonly unusedMonthlyExtraCents: number
  readonly allocations: readonly ExtraAllocationItem[]
}

export interface SameDayScheduledPayment {
  readonly loanId: string
  readonly loanName: string
  readonly monthlyPaymentCents: number
  readonly scheduledPaidCents: number
  readonly balanceAfterScheduledCents: number
  readonly clearedByOneTime: boolean
}

export interface ProjectionSummary {
  readonly status: 'paid-off' | 'projection-limit' | 'insufficient-payment'
  readonly payoffDate: string | null
  readonly remainingInterestCents: number | null
  readonly totalPaymentsCents: number | null
  readonly allocationHash: string
}

export interface MaterializedRecurringProjection {
  readonly portfolio: PortfolioProjection
  readonly recurringExtraEvents: readonly RecurringExtraEvent[]
  readonly sameDayScheduledPayments: readonly SameDayScheduledPayment[]
  readonly allocationHash: string
}

interface MutableLedger {
  readonly index: number
  readonly idHash: number
  readonly loan: LoanRecord
  date: string
  dayNum: number
  principalCents: number
  accruedInterestCents: number
  futureInterestCents: number
  totalPaymentsCents: number
  paymentCount: number
  scheduledCount: number
  last12InterestCents: number
  last12PaymentsCents: number
  lastPaymentDate: string | null
  schedule: Payment[] | null
}

function recurringStartAnchor(loans: readonly LoanRecord[]): { date: string; dueDay: number } | null {
  let best: { date: string; dueDay: number } | null = null
  for (const loan of loans) {
    const dueDay = effectiveDueDay(loan)
    if (!best || loan.nextPaymentDate < best.date || (loan.nextPaymentDate === best.date && dueDay < best.dueDay)) {
      best = { date: loan.nextPaymentDate, dueDay }
    }
  }
  return best
}

export function recurringStartDate(loans: readonly LoanRecord[]): string | null {
  return recurringStartAnchor(loans)?.date ?? null
}

function buildPreparedCalendar(loans: readonly LoanRecord[]): PreparedCalendar {
  const start = recurringStartAnchor(loans)
  if (!start) {
    return { slots: [], loanBalanceDays: [], startDate: null }
  }
  const events = new Map<string, { loans: number[]; extraMonthly: boolean }>()
  const loanDueDays = loans.map((loan) => effectiveDueDay(loan))
  function eventOn(date: string) {
    let event = events.get(date)
    if (!event) {
      event = { loans: [], extraMonthly: false }
      events.set(date, event)
    }
    return event
  }
  for (let month = 0; month < 1_200; month++) {
    eventOn(addMonths(start.date, month, start.dueDay)).extraMonthly = true
    loans.forEach((loan, index) => eventOn(addMonths(loan.nextPaymentDate, month, loanDueDays[index])).loans.push(index))
  }
  const slots: CalendarSlot[] = [...events]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, event]) => ({
      date,
      dayNum: dayNumber(date),
      loans: event.loans,
      extraMonthly: event.extraMonthly,
    }))
  const loanBalanceDays = loans.map((loan) => dayNumber(loan.balanceDate))
  return { slots, loanBalanceDays, startDate: start.date }
}

// A goal search or recommendation run shares this immutable pre-sorted calendar
// across all candidate evaluations with zero per-candidate cloning or sorting.
export function createRecurringPaymentCalendar(loans: readonly LoanRecord[]): () => PreparedCalendar {
  const snapshot = loans.map((loan) => ({ ...loan }))
  let calendar: PreparedCalendar | undefined
  return () => (calendar ??= buildPreparedCalendar(snapshot))
}

export function createPreparedCalendar(loans: readonly LoanRecord[]): PreparedCalendar {
  return buildPreparedCalendar(loans)
}

function normalizeExtraPayments(
  loans: readonly LoanRecord[],
  extraPayment?: TargetedOneTimePayment | readonly TargetedOneTimePayment[],
): readonly TargetedOneTimePayment[] {
  if (!extraPayment) return []
  const list = Array.isArray(extraPayment) ? extraPayment : [extraPayment]
  if (!list.length) return []
  const date = list[0]!.date
  const unavailable = oneTimePaymentAvailability(loans, date)
  if (unavailable) throw new Error(unavailable)
  const seen = new Set<string>()
  let total = 0
  for (const item of list) {
    if (item.date !== date) throw new Error('One-time payments must share the same payment date.')
    if (!loans.some((loan) => loan.id === item.loanId)) throw new Error('Choose an existing loan for the extra payment.')
    if (seen.has(item.loanId)) throw new Error('Every extra payment target must be unique.')
    seen.add(item.loanId)
    if (!Number.isSafeInteger(item.amountCents) || item.amountCents < 0 || item.amountCents > 1_000_000_000) {
      throw new Error('The extra payment must be in whole cents between $0 and $10,000,000.')
    }
    total += item.amountCents
    if (total > 1_000_000_000) {
      throw new Error('The extra payment must be in whole cents between $0 and $10,000,000.')
    }
  }
  return list
}

function mixHash(h: number, value: number): number {
  return Math.imul(h ^ (value >>> 0), 16777619) >>> 0
}

function hashLoanId(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h = mixHash(h, id.charCodeAt(i))
  }
  return h
}

export interface CalendarProjectionOptions {
  readonly extraMonthlyCents: number
  readonly extraPayments?: TargetedOneTimePayment | readonly TargetedOneTimePayment[]
  readonly policy?: RepaymentStrategy | RecurringPolicy
  readonly rollFreedMinimums?: boolean
  readonly calendar?: PreparedCalendar | (() => PreparedCalendar)
  readonly stopAfterDate?: string
}

// Single shared payment-calculation kernel used by both fast summary/goal ranking
// and full materialized projections so rounding can never drift between paths.
function executeKernel(
  loans: readonly LoanRecord[],
  options: CalendarProjectionOptions,
  collectSchedule: boolean,
): { summary: ProjectionSummary; materialized: MaterializedRecurringProjection | null } | null {
  const policy = toRecurringPolicy(options.policy ?? 'highest-rate')
  const extraMonthlyCents = options.extraMonthlyCents
  const rollFreedMinimums = options.rollFreedMinimums ?? true
  if (!Number.isSafeInteger(extraMonthlyCents) || extraMonthlyCents < 0 || extraMonthlyCents > 1_000_000_000) {
    throw new Error('The extra monthly amount must be in whole cents between $0 and $10,000,000.')
  }
  if (!loans.length) return null
  validatePortfolio(loans)
  loans.forEach(validateLoan)
  if (policy.kind === 'target-loan' && !loans.some((loan) => loan.id === policy.loanId)) {
    throw new Error('Choose an existing loan for the repayment strategy.')
  }
  const extraList = normalizeExtraPayments(loans, options.extraPayments)
  const activeExtraList = extraList.filter((item) => item.amountCents > 0)
  const effectiveRoll = rollFreedMinimums && loans.length > 1

  // When materializing schedules with both extra monthly and effective rollover off,
  // delegate to projectPortfolio so independent per-loan schedules remain exact.
  // Fast summary/goal evaluations ALWAYS run through the pre-sorted calendar kernel below!
  if (collectSchedule && extraMonthlyCents === 0 && !effectiveRoll && !options.stopAfterDate) {
    const portfolio = projectPortfolio(loans, activeExtraList.length ? activeExtraList : undefined)
    if (!portfolio) return null
    let h1 = 2166136261
    let h2 = 374761393
    if (activeExtraList.length) {
      const extraDay = dayNumber(activeExtraList[0]!.date)
      for (const item of activeExtraList) {
        const idx = loans.findIndex((l) => l.id === item.loanId)
        const extraRow = portfolio.loans[idx]?.projection.schedule.find((p) => p.kind === 'extra')
        const applied = extraRow?.paymentCents ?? 0
        if (applied > 0) {
          const idHash = hashLoanId(item.loanId)
          h1 = mixHash(mixHash(mixHash(h1, extraDay), idHash), applied)
          h2 = mixHash(mixHash(mixHash(h2, 1), idHash ^ 0x9e3779b9), applied)
        }
      }
    }
    const allocationHash = `${h1.toString(16)}-${h2.toString(16)}`
    const proj = portfolio.projection
    const sameDayScheduledPayments: SameDayScheduledPayment[] = []
    if (collectSchedule && activeExtraList.length) {
      const extraDate = activeExtraList[0]!.date
      for (const { loan, projection } of portfolio.loans) {
        if (loan.nextPaymentDate !== extraDate) continue
        const extraRow = projection.schedule.find((p) => p.date === extraDate && p.kind === 'extra')
        const schedRow = projection.schedule.find((p) => p.date === extraDate && p.kind === 'scheduled')
        const clearedByOneTime = Boolean(extraRow && extraRow.balanceCents === 0)
        sameDayScheduledPayments.push({
          loanId: loan.id,
          loanName: loan.name,
          monthlyPaymentCents: loan.monthlyPaymentCents,
          scheduledPaidCents: schedRow?.paymentCents ?? 0,
          balanceAfterScheduledCents: schedRow?.balanceCents ?? extraRow?.balanceCents ?? (loan.principalCents + loan.accruedInterestCents),
          clearedByOneTime,
        })
      }
    }
    const summary: ProjectionSummary = {
      status: proj.status,
      payoffDate: proj.status === 'paid-off' ? proj.payoffDate : null,
      remainingInterestCents: proj.status === 'paid-off' ? proj.remainingInterestCents : null,
      totalPaymentsCents: proj.status === 'paid-off' ? proj.totalPaymentsCents : null,
      allocationHash,
    }
    return {
      summary,
      materialized: collectSchedule
        ? { portfolio, recurringExtraEvents: [], sameDayScheduledPayments, allocationHash }
        : null,
    }
  }

  const prepared = options.calendar
    ? (typeof options.calendar === 'function' ? options.calendar() : options.calendar)
    : buildPreparedCalendar(loans)

  const ledgers: MutableLedger[] = loans.map((loan, index) => ({
    index,
    idHash: hashLoanId(loan.id),
    loan,
    date: loan.balanceDate,
    dayNum: prepared.loanBalanceDays[index] ?? dayNumber(loan.balanceDate),
    principalCents: loan.principalCents,
    accruedInterestCents: loan.accruedInterestCents,
    futureInterestCents: 0,
    totalPaymentsCents: 0,
    paymentCount: 0,
    scheduledCount: 0,
    last12InterestCents: 0,
    last12PaymentsCents: 0,
    lastPaymentDate: null,
    schedule: collectSchedule ? [] : null,
  }))

  let remainingActive = ledgers.length
  let h1 = 2166136261
  let h2 = 374761393

  function balanceOnDay(ledger: MutableLedger, slotDayNum: number): number {
    return ledger.principalCents + ledger.accruedInterestCents
      + Math.round(ledger.principalCents * ledger.loan.annualRatePercent / 100 * (slotDayNum - ledger.dayNum) / 365)
  }

  const isIndependentSummary = extraMonthlyCents === 0 && !effectiveRoll && !options.stopAfterDate

  function pay(ledger: MutableLedger, date: string, slotDayNum: number, amountCents: number, kind: Payment['kind']): number {
    if (ledger.principalCents + ledger.accruedInterestCents === 0) return 0
    if (amountCents <= 0 && !(kind === 'scheduled' && isIndependentSummary)) return 0
    const newInterestCents = Math.round(
      ledger.principalCents * ledger.loan.annualRatePercent / 100 * (slotDayNum - ledger.dayNum) / 365,
    )
    const accruedInterestCents = ledger.accruedInterestCents + newInterestCents
    const totalOwed = ledger.principalCents + accruedInterestCents
    const paymentCents = Math.min(amountCents, totalOwed)
    const interestPaidCents = Math.min(paymentCents, accruedInterestCents)
    const principalPaidCents = paymentCents - interestPaidCents
    const nextPrincipal = ledger.principalCents - principalPaidCents
    const nextAccrued = accruedInterestCents - interestPaidCents
    const balanceCents = nextPrincipal + nextAccrued

    ledger.date = date
    ledger.dayNum = slotDayNum
    ledger.principalCents = nextPrincipal
    ledger.accruedInterestCents = nextAccrued
    ledger.futureInterestCents += newInterestCents
    ledger.totalPaymentsCents += paymentCents
    ledger.paymentCount++
    if (kind === 'scheduled') {
      ledger.scheduledCount++
      if (ledger.scheduledCount > 1_188) {
        ledger.last12InterestCents += newInterestCents
        ledger.last12PaymentsCents += paymentCents
      }
    }
    ledger.lastPaymentDate = date

    if (balanceCents === 0) remainingActive--

    if (kind !== 'scheduled') {
      h1 = mixHash(mixHash(mixHash(h1, slotDayNum), ledger.idHash), paymentCents)
      h2 = mixHash(mixHash(mixHash(h2, kind === 'extra' ? 1 : 2), ledger.idHash ^ 0x9e3779b9), paymentCents)
    }

    if (ledger.schedule) {
      ledger.schedule.push({
        kind,
        date,
        paymentCents,
        newInterestCents,
        interestPaidCents,
        principalPaidCents,
        principalCents: nextPrincipal,
        accruedInterestCents: nextAccrued,
        balanceCents,
      })
    }
    return paymentCents
  }

  const loanIndexById = new Map<string, number>()
  loans.forEach((loan, idx) => loanIndexById.set(loan.id, idx))
  const pinnedIndex = policy.kind === 'target-loan' ? (loanIndexById.get(policy.loanId) ?? -1) : -1

  const extraDate = activeExtraList[0]?.date ?? null
  const extraDayNum = extraDate ? dayNumber(extraDate) : null
  const firstSlotDate = prepared.slots[0]?.date ?? null
  const extraMatchesFirstSlot = extraDate !== null && extraDate === firstSlotDate
  const clearedByOneTimeIndices = new Set<number>()

  const applyOneTime = () => {
    if (!activeExtraList.length || extraDate === null || extraDayNum === null) return
    for (const item of activeExtraList) {
      const idx = loanIndexById.get(item.loanId)
      if (idx === undefined) throw new Error('Missing extra payment target.')
      const ledger = ledgers[idx]!
      pay(ledger, extraDate, extraDayNum, item.amountCents, 'extra')
      if (ledger.principalCents + ledger.accruedInterestCents === 0) {
        clearedByOneTimeIndices.add(idx)
      }
    }
  }

  const recurringExtraEvents: RecurringExtraEvent[] = []
  const sameDayScheduledPayments: SameDayScheduledPayment[] = []

  // Apply one-time payments strictly prior to the first scheduled slot when earlier.
  if (extraDate && !extraMatchesFirstSlot) {
    applyOneTime()
  }

  // Reusable scratch buffer for priority sorting active loans on each slot.
  const activePriority: { ledger: MutableLedger; balanceCents: number }[] = []
  const stopAfterDate = options.stopAfterDate

  if (remainingActive > 0) {
    for (let slotIndex = 0; slotIndex < prepared.slots.length; slotIndex++) {
      const slot = prepared.slots[slotIndex]!
      if (stopAfterDate && slot.date > stopAfterDate) break

      if (slotIndex === 0 && extraMatchesFirstSlot) {
        applyOneTime()
        if (remainingActive === 0) {
          if (collectSchedule) {
            for (const index of slot.loans) {
              const ledger = ledgers[index]!
              sameDayScheduledPayments.push({
                loanId: ledger.loan.id,
                loanName: ledger.loan.name,
                monthlyPaymentCents: ledger.loan.monthlyPaymentCents,
                scheduledPaidCents: 0,
                balanceAfterScheduledCents: 0,
                clearedByOneTime: clearedByOneTimeIndices.has(index),
              })
            }
          }
          break
        }
      }

      const enteredBudget = slot.extraMonthly ? extraMonthlyCents : 0
      let rolloverBudget = 0
      const rolloverSources: RolloverSource[] | null = collectSchedule ? [] : null

      // Reserve every minimum due today before allocating any extra or freed minimum.
      for (const index of slot.loans) {
        const ledger = ledgers[index]!
        const minCents = ledger.loan.monthlyPaymentCents
        const used = pay(ledger, slot.date, slot.dayNum, minCents, 'scheduled')
        if (collectSchedule && slotIndex === 0 && extraMatchesFirstSlot) {
          sameDayScheduledPayments.push({
            loanId: ledger.loan.id,
            loanName: ledger.loan.name,
            monthlyPaymentCents: minCents,
            scheduledPaidCents: used,
            balanceAfterScheduledCents: ledger.principalCents + ledger.accruedInterestCents,
            clearedByOneTime: clearedByOneTimeIndices.has(index),
          })
        }
        if (effectiveRoll && minCents > used) {
          const freed = minCents - used
          rolloverBudget += freed
          rolloverSources?.push({
            loanId: ledger.loan.id,
            loanName: ledger.loan.name,
            freedCents: freed,
            fullMinimumCents: minCents,
            scheduledPaidCents: used,
            isPartialFinalMonth: used > 0,
          })
        }
      }

      const totalAvailableCents = enteredBudget + rolloverBudget
      let extraBudget = totalAvailableCents
      const allocations: ExtraAllocationItem[] | null = collectSchedule ? [] : null

      if (extraBudget > 0 && remainingActive > 0) {
        activePriority.length = 0
        for (const ledger of ledgers) {
          if (ledger.dayNum <= slot.dayNum && ledger.principalCents + ledger.accruedInterestCents > 0) {
            activePriority.push({
              ledger,
              balanceCents: policy.kind === 'smallest-balance' ? balanceOnDay(ledger, slot.dayNum) : 0,
            })
          }
        }
        activePriority.sort((left, right) => {
          if (policy.kind === 'target-loan') {
            if (left.ledger.index === pinnedIndex && right.ledger.index !== pinnedIndex) return -1
            if (right.ledger.index === pinnedIndex && left.ledger.index !== pinnedIndex) return 1
            return right.ledger.loan.annualRatePercent - left.ledger.loan.annualRatePercent
              || left.ledger.loan.id.localeCompare(right.ledger.loan.id)
          }
          if (policy.kind === 'smallest-balance') {
            return left.balanceCents - right.balanceCents
              || left.ledger.loan.id.localeCompare(right.ledger.loan.id)
          }
          return right.ledger.loan.annualRatePercent - left.ledger.loan.annualRatePercent
            || left.ledger.loan.id.localeCompare(right.ledger.loan.id)
        })

        for (const { ledger } of activePriority) {
          if (extraBudget <= 0) break
          const paid = pay(ledger, slot.date, slot.dayNum, extraBudget, 'monthly-extra')
          if (paid > 0) {
            extraBudget -= paid
            allocations?.push({
              loanId: ledger.loan.id,
              loanName: ledger.loan.name,
              amountCents: paid,
              paidOff: ledger.principalCents + ledger.accruedInterestCents === 0,
            })
          }
        }
      }

      if (collectSchedule && totalAvailableCents > 0) {
        const appliedCents = totalAvailableCents - extraBudget
        // Explicit rollover-first attribution: redirected minimums fund payments before entered extra.
        const appliedRolloverCents = Math.min(rolloverBudget, appliedCents)
        const appliedMonthlyExtraCents = appliedCents - appliedRolloverCents
        recurringExtraEvents.push({
          date: slot.date,
          enteredMonthlyBudgetCents: enteredBudget,
          rolloverSources: rolloverSources!,
          rolloverBudgetCents: rolloverBudget,
          totalAvailableCents,
          appliedCents,
          appliedRolloverCents,
          appliedMonthlyExtraCents,
          unusedRolloverCents: rolloverBudget - appliedRolloverCents,
          unusedMonthlyExtraCents: enteredBudget - appliedMonthlyExtraCents,
          allocations: allocations!,
        })
      }

      if (remainingActive === 0) break
    }
  }

  const allocationHash = `${h1.toString(16)}-${h2.toString(16)}`
  const allPaidOff = remainingActive === 0 && ledgers.every((ledger) => ledger.lastPaymentDate !== null)

  let payoffDate: string | null = null
  let remainingInterestCents: number | null = null
  let totalPaymentsCents: number | null = null
  if (allPaidOff) {
    let maxDate = ''
    let sumInterest = 0
    let sumPayments = 0
    for (const ledger of ledgers) {
      if (ledger.lastPaymentDate! > maxDate) maxDate = ledger.lastPaymentDate!
      sumInterest += ledger.loan.accruedInterestCents + ledger.futureInterestCents
      sumPayments += ledger.totalPaymentsCents
    }
    payoffDate = maxDate
    remainingInterestCents = sumInterest
    totalPaymentsCents = sumPayments
  }

  const hasInsufficientUnpaid = !allPaidOff && isIndependentSummary && ledgers.some((ledger) =>
    ledger.principalCents + ledger.accruedInterestCents > 0
    && ledger.scheduledCount >= 1_200
    && ledger.last12PaymentsCents <= ledger.last12InterestCents,
  )

  const summary: ProjectionSummary = {
    status: allPaidOff ? 'paid-off' : hasInsufficientUnpaid ? 'insufficient-payment' : 'projection-limit',
    payoffDate,
    remainingInterestCents,
    totalPaymentsCents,
    allocationHash,
  }

  if (!collectSchedule) {
    return { summary, materialized: null }
  }

  const portfolio = summarizePortfolio(ledgers.map((ledger) => {
    const schedule = ledger.schedule!
    const lastPayment = schedule.at(-1)
    let projection: Projection = { status: 'projection-limit', schedule }
    if (ledger.principalCents + ledger.accruedInterestCents === 0 && lastPayment) {
      projection = {
        status: 'paid-off',
        schedule,
        payoffDate: lastPayment.date,
        paymentCount: ledger.paymentCount,
        futureInterestCents: ledger.futureInterestCents,
        remainingInterestCents: ledger.loan.accruedInterestCents + ledger.futureInterestCents,
        totalPaymentsCents: ledger.totalPaymentsCents,
      }
    }
    return { loan: ledger.loan, projection }
  }))!

  return {
    summary,
    materialized: {
      portfolio,
      recurringExtraEvents,
      sameDayScheduledPayments,
      allocationHash,
    },
  }
}

export function projectRecurringSummary(
  loans: readonly LoanRecord[],
  options: CalendarProjectionOptions,
): ProjectionSummary | null {
  return executeKernel(loans, options, false)?.summary ?? null
}

export function materializeRecurringProjection(
  loans: readonly LoanRecord[],
  options: CalendarProjectionOptions,
): MaterializedRecurringProjection | null {
  return executeKernel(loans, options, true)?.materialized ?? null
}

export function createRecurringPaymentProjector(
  loans: readonly LoanRecord[],
  extraMonthlyCents: number,
  rollFreedMinimums = true,
  calendar?: () => PreparedCalendar,
) {
  const snapshot = loans.map((loan) => ({ ...loan }))
  const getCalendar = calendar ?? createRecurringPaymentCalendar(snapshot)
  return (
    extraPayment?: TargetedOneTimePayment | readonly TargetedOneTimePayment[],
    strategy: RepaymentStrategy | RecurringPolicy = 'highest-rate',
  ): PortfolioProjection | null =>
    materializeRecurringProjection(snapshot, {
      extraMonthlyCents,
      extraPayments: extraPayment,
      policy: strategy,
      rollFreedMinimums,
      calendar: getCalendar,
    })?.portfolio ?? null
}

export function projectRecurringPayments(
  loans: readonly LoanRecord[],
  extraMonthlyCents: number,
  extraPayment?: TargetedOneTimePayment | readonly TargetedOneTimePayment[],
  strategy: RepaymentStrategy | RecurringPolicy = 'highest-rate',
  rollFreedMinimums = true,
): PortfolioProjection | null {
  return materializeRecurringProjection(loans, {
    extraMonthlyCents,
    extraPayments: extraPayment,
    policy: strategy,
    rollFreedMinimums,
  })?.portfolio ?? null
}
