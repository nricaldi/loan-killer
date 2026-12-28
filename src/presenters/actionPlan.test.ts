import { describe, expect, it } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import { payoffToday } from '../domain/payoffToday'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { buildActionPlan, computeDuplicateOrdinals, type ActionPlanInput } from './actionPlan'

const loanA: LoanRecord = {
  id: 'loan-a', fromExample: false, name: 'Loan A', type: 'unsubsidized',
  principalCents: 100000, accruedInterestCents: 2500, annualRatePercent: 5.5,
  monthlyPaymentCents: 30000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01',
}
const loanB: LoanRecord = {
  id: 'loan-b', fromExample: false, name: 'Loan B', type: 'unsubsidized',
  principalCents: 50000, accruedInterestCents: 0, annualRatePercent: 6.8,
  monthlyPaymentCents: 25000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-15',
}

function baseInput(overrides: Partial<ActionPlanInput> = {}): ActionPlanInput {
  const all = overrides.allSortedLoans ?? [loanA, loanB]
  const loans = overrides.includedLoans ?? all
  return {
    allSortedLoans: all,
    includedLoans: loans,
    baselinePortfolio: projectPortfolio(loans),
    warningLoanCount: 0,
    activeRecommendation: null,
    selected: 'one-time',
    fullPayoff: null,
    fullPayoffSource: null,
    payoffTodayTotalCents: null,
    hasInvalidDraft: false,
    goalBusy: false,
    isUpdating: false,
    disabledOneTimeCents: 0,
    disabledMonthlyCents: 0,
    ...overrides,
  }
}

describe('actionPlan presenter', () => {
  it('enforces the 8-tier precedence stack and suppresses send imperatives when invalid or updating', () => {
    const rec = recommendPayments([loanA, loanB], { oneTimeCents: 15000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!

    // Tier 1: empty
    expect(buildActionPlan(baseInput({ allSortedLoans: [], includedLoans: [], baselinePortfolio: null })).hero.kind).toBe('empty')

    // Tier 2: all hidden beats everything else
    const allHidden = buildActionPlan(baseInput({ includedLoans: [], baselinePortfolio: null, activeRecommendation: rec, hasInvalidDraft: true }))
    expect(allHidden.hero.kind).toBe('all-hidden')
    expect(allHidden.hero.footer).toEqual({ kind: 'include-all', label: 'Include all 2 loans' })
    expect(allHidden.allocations).toEqual([])

    // Tier 3: invalid draft suppresses send imperative even when a previous recommendation exists
    const invalid = buildActionPlan(baseInput({ activeRecommendation: rec, hasInvalidDraft: true, invalidMessage: 'Enter a valid amount.' }))
    expect(invalid.hero.kind).toBe('invalid')
    expect(invalid.hero.headline).toBe('Check your payment amounts')
    expect(invalid.hero.headline).not.toContain('Send')
    expect(invalid.allocations).toEqual([])

    // Tier 4: updating keeps the previous settled card layout intact to avoid layout shift, while marking it updating and clearing allocations/announcements
    const settled = buildActionPlan(baseInput({ activeRecommendation: rec }))
    const updating = buildActionPlan(baseInput({ activeRecommendation: rec, isUpdating: true }))
    expect(updating.hero.kind).toBe('active')
    expect(updating.hero.updating).toBe(true)
    expect(updating.hero.badge).toEqual({ text: 'Updating…', tone: 'muted' })
    expect(updating.hero.headline).toBe(settled.hero.headline)
    expect(updating.hero.impact).toEqual(settled.hero.impact)
    expect(updating.hero.footer).toEqual(settled.hero.footer)
    expect(updating.allocations).toEqual([])
    expect(updating.announcement).toBe('')
  })

  it('frames one-time recommendations unmistakably and exposes oversized budget payoff preview CTA', () => {
    const loans = [loanA, loanB]
    const quote = payoffToday(loans, '2025-01-01')
    const rec = recommendPayments(loans, { oneTimeCents: 200000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!
    const out = buildActionPlan(baseInput({
      activeRecommendation: rec,
      selected: 'one-time',
      payoffTodayTotalCents: quote.totalCents,
    }))
    expect(out.hero.kind).toBe('active')
    expect(out.hero.headline).toMatch(/^Send \$/)
    expect(out.hero.notes[0]).toContain('left over')
    expect(out.hero.previewFullPayoffCta).toBe('Preview paying off both loans today')
    expect(out.hero.footer.kind).toBe('why')
    expect(out.hero.footer.label).toBe('Why Loan A over Loan B?')
    expect(out.hero.footer.subtitle).toContain('only owes $500.00')
  })

  it('derives monthly recipients strictly from firstMonthlyPayments including splits and partial first months', () => {
    // Loan B finishes in first month with $500 extra so extra splits across Loan B and Loan A on the same date
    const smallB: LoanRecord = { ...loanB, principalCents: 27000, accruedInterestCents: 0, annualRatePercent: 8, monthlyPaymentCents: 25000, nextPaymentDate: '2025-02-01' }
    const rec = recommendPayments([loanA, smallB], { oneTimeCents: 0, extraMonthlyCents: 10000, date: '2025-01-01', rollFreedMinimums: false }).plans.monthly!
    expect(rec.firstMonthlyPayments.length).toBeGreaterThan(1)
    const split = buildActionPlan(baseInput({
      allSortedLoans: [loanA, smallB],
      includedLoans: [loanA, smallB],
      activeRecommendation: rec,
      selected: 'monthly',
    }))
    expect(split.hero.headline).toMatch(/^Split your first \$100\.00 extra on Feb 1, 2025$/)
    expect(split.hero.headline).not.toContain('then')
    expect(split.hero.steps?.[0]?.recipients).toHaveLength(2)
    expect(split.allocations).toHaveLength(2)
    expect(split.allocations.every(a => a.recurringStartDate === '2025-02-01')).toBe(true)

    // Partial first month: single small loan needs less than entered $100 monthly extra
    const tinyLoan: LoanRecord = { ...loanA, principalCents: 34000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 30000 }
    const partialRec = recommendPayments([tinyLoan], { oneTimeCents: 0, extraMonthlyCents: 10000, date: '2025-01-01', rollFreedMinimums: false }).plans.monthly!
    const partial = buildActionPlan(baseInput({
      allSortedLoans: [tinyLoan],
      includedLoans: [tinyLoan],
      activeRecommendation: partialRec,
      selected: 'monthly',
    }))
    expect(partial.hero.headline).toBe('Send $40.00 extra to Loan A on Feb 1, 2025')
    expect(partial.hero.subline).toContain('$60.00 of your $100.00/mo budget isn’t needed this month')
  })

  it('separates Today and First monthly extra rows in combined mode and suppresses recurring when none is needed', () => {
    const tinyLoan: LoanRecord = { ...loanA, principalCents: 5000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 2000 }
    const rec = recommendPayments([tinyLoan], { oneTimeCents: 5000, extraMonthlyCents: 10000, date: '2025-01-01', rollFreedMinimums: false }).plans.combined!
    const combined = buildActionPlan(baseInput({
      allSortedLoans: [tinyLoan],
      includedLoans: [tinyLoan],
      activeRecommendation: rec,
      selected: 'combined',
    }))
    expect(combined.hero.steps).toHaveLength(2)
    expect(combined.hero.steps![0]!.label).toBe('Today')
    expect(combined.hero.steps![0]!.paysOffBadge).toBe('Pays off')
    expect(combined.hero.steps![1]!.headline).toContain('No monthly extra needed')
  })

  it('shows subset banner when viewing one-time or monthly subset of a combined input', () => {
    const rec = recommendPayments([loanA], { oneTimeCents: 30000, extraMonthlyCents: 10000, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!
    const out = buildActionPlan(baseInput({
      allSortedLoans: [loanA],
      includedLoans: [loanA],
      activeRecommendation: rec,
      selected: 'one-time',
    }))
    expect(out.hero.subsetBanner).toBe('Excluding your $100.00/mo extra')
  })

  it('scopes payoff claims when loans are hidden and preserves stable duplicate ordinals', () => {
    const dup1: LoanRecord = { ...loanA, id: 'dup-1', name: 'Direct Loan' }
    const dup2: LoanRecord = { ...loanB, id: 'dup-2', name: 'Direct Loan' }
    const ordinals = computeDuplicateOrdinals([dup1, dup2])
    expect(ordinals).toEqual({ 'dup-1': 1, 'dup-2': 2 })

    // Hide dup-1; dup-2 must STILL keep #2 and avoid unqualified "Debt-free"
    const idleHidden = buildActionPlan(baseInput({
      allSortedLoans: [dup1, dup2],
      includedLoans: [dup2],
      baselinePortfolio: projectPortfolio([dup2]),
    }))
    expect(idleHidden.hero.eyebrow).toContain('1 OF 2 LOANS INCLUDED')
    expect(idleHidden.hero.headline).toContain('Included loans paid off')
    expect(idleHidden.hero.headline).not.toContain('Debt-free')
    expect(idleHidden.ordinals['dup-2']).toBe(2)

    const rec = recommendPayments([dup2], { oneTimeCents: 10000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!
    const activeHidden = buildActionPlan(baseInput({
      allSortedLoans: [dup1, dup2],
      includedLoans: [dup2],
      activeRecommendation: rec,
      selected: 'one-time',
    }))
    expect(activeHidden.hero.headline).toContain('Direct Loan #2')
    expect(activeHidden.hero.impact?.payoffDateLabel).toBe('Included loans paid off')
  })

  it('handles full payoff inline for <= 3 loans and expandable footer for > 3 loans', () => {
    const fourLoans: LoanRecord[] = [1, 2, 3, 4].map(n => ({
      ...loanB, id: `l-${n}`, name: `Loan ${n}`, principalCents: 10000 * n,
    }))
    const quote4 = payoffToday(fourLoans, '2025-01-01')
    const out4 = buildActionPlan(baseInput({
      allSortedLoans: fourLoans,
      includedLoans: fourLoans,
      fullPayoff: { ...quote4, requestedOneTimeCents: quote4.totalCents + 50000, requestedMonthlyCents: 10000 },
      fullPayoffSource: 'budget',
    }))
    expect(out4.hero.kind).toBe('full-payoff')
    expect(out4.hero.inlineFullPayoffAllocations).toBeUndefined()
    expect(out4.hero.fullPayoffAllocations).toHaveLength(4)
    expect(out4.hero.footer).toEqual({ kind: 'full-payoff-details', label: 'View all 4 payoff amounts' })
    expect(out4.hero.showExitBudgetFullPayoff).toBe(true)
    expect(out4.hero.notes).toContain('$500.00 of your $1,500.00 is left over.')
    expect(out4.hero.notes).toContain('No monthly extra is needed.')

    const quote2 = payoffToday([loanA, loanB], '2025-01-01')
    const out2 = buildActionPlan(baseInput({
      fullPayoff: { ...quote2, requestedOneTimeCents: quote2.totalCents, requestedMonthlyCents: 0 },
      fullPayoffSource: 'goal',
    }))
    expect(out2.hero.inlineFullPayoffAllocations).toHaveLength(2)
    expect(out2.hero.footer.kind).toBe('none')
    expect(out2.hero.showExitBudgetFullPayoff).toBe(false)
  })

  it('distinguishes insufficient-payment vs projection-limit and handles disabled extra cards in idle state', () => {
    const growing: LoanRecord = { ...loanA, principalCents: 100000000, annualRatePercent: 20, monthlyPaymentCents: 100 }
    const idleGrowing = buildActionPlan(baseInput({
      allSortedLoans: [growing],
      includedLoans: [growing],
      warningLoanCount: 1,
      disabledOneTimeCents: 15000,
    }))
    expect(idleGrowing.hero.kind).toBe('idle')
    expect(idleGrowing.hero.headline).toContain('pay down every loan')
    expect(idleGrowing.hero.footer.sublabel).toBe('1 needs attention')
    expect(idleGrowing.hero.notes).toContain('$150.00 one-time payment is switched off.')

    const rec = recommendPayments([growing], { oneTimeCents: 100, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!
    const incomplete = buildActionPlan(baseInput({
      allSortedLoans: [growing],
      includedLoans: [growing],
      activeRecommendation: rec,
      selected: 'one-time',
    }))
    expect(incomplete.hero.kind).toBe('incomplete')
    expect(incomplete.hero.headline).toContain('pay down every loan')
    expect(incomplete.hero.subline).toContain('isn’t reducing its balance')
    expect(incomplete.hero.footer.kind).toBe('review-minimums')
  })

  it('calls out ties, goal-constrained ties, negative savings, and missing-baseline plan totals', () => {
    const tiedA: LoanRecord = { ...loanA, id: 't-1', name: 'Tie A', annualRatePercent: 5, principalCents: 50000, accruedInterestCents: 0, monthlyPaymentCents: 10000 }
    const tiedB: LoanRecord = { ...loanA, id: 't-2', name: 'Tie B', annualRatePercent: 5, principalCents: 50000, accruedInterestCents: 0, monthlyPaymentCents: 10000 }
    const recGoal = recommendPayments([tiedA, tiedB], { oneTimeCents: 10000, extraMonthlyCents: 0, date: '2025-01-01', payoffBy: '2026-01-31', rollFreedMinimums: false }).plans['one-time']!
    const outTie = buildActionPlan(baseInput({
      allSortedLoans: [tiedA, tiedB],
      includedLoans: [tiedA, tiedB],
      activeRecommendation: recGoal,
      selected: 'one-time',
    }))
    expect(outTie.hero.tieNote).toBe('One of the lowest-interest options meeting your goal.')

    // Zero minimum baseline, payable monthly plan
    const zeroMin: LoanRecord = { ...loanA, monthlyPaymentCents: 0 }
    const recZero = recommendPayments([zeroMin], { oneTimeCents: 0, extraMonthlyCents: 20000, date: '2025-01-01', rollFreedMinimums: false }).plans.monthly!
    const outZero = buildActionPlan(baseInput({
      allSortedLoans: [zeroMin],
      includedLoans: [zeroMin],
      activeRecommendation: recZero,
      selected: 'monthly',
    }))
    expect(outZero.hero.impact?.kind).toBe('plan-totals')
    expect(outZero.hero.impact?.note).toContain('savings aren’t available')
  })

  it('includes the payment date for full monthly extras and per-loan split details in announcements', () => {
    const recFull = recommendPayments([loanA, loanB], {
      oneTimeCents: 0,
      extraMonthlyCents: 10000,
      date: '2025-01-01',
      rollFreedMinimums: false,
    }).plans.monthly!
    const outFull = buildActionPlan(baseInput({
      activeRecommendation: recFull,
      selected: 'monthly',
    }))
    expect(outFull.announcement).toContain('Send your first $100.00 extra to Loan B on Feb 1, 2025.')

    const smallA: LoanRecord = { ...loanA, principalCents: 15000, accruedInterestCents: 0, monthlyPaymentCents: 10000, annualRatePercent: 8 }
    const recSplit = recommendPayments([smallA, loanB], {
      oneTimeCents: 0,
      extraMonthlyCents: 10000,
      date: '2025-01-01',
      rollFreedMinimums: false,
    }).plans.monthly!
    const outSplit = buildActionPlan(baseInput({
      allSortedLoans: [smallA, loanB],
      includedLoans: [smallA, loanB],
      activeRecommendation: recSplit,
      selected: 'monthly',
    }))
    expect(outSplit.hero.steps?.[0]?.recipients.length).toBeGreaterThan(1)
    expect(outSplit.announcement).toContain('Feb 1, 2025')
    expect(outSplit.announcement).toContain('to Loan A')
    expect(outSplit.announcement).toContain('to Loan B')
  })
})
