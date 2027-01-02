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
  it('enforces the precedence stack and keeps settled layout stable while updating', () => {
    const rec = recommendPayments([loanA, loanB], { oneTimeCents: 15000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!

    // Tier 1: empty
    expect(buildActionPlan(baseInput({ allSortedLoans: [], includedLoans: [], baselinePortfolio: null })).hero.kind).toBe('empty')

    // Tier 2: all hidden beats everything else
    const allHidden = buildActionPlan(baseInput({ includedLoans: [], baselinePortfolio: null, activeRecommendation: rec, hasInvalidDraft: true }))
    expect(allHidden.hero.kind).toBe('all-hidden')
    expect(allHidden.hero.footer).toEqual({ kind: 'include-all', label: 'Include all 2 loans' })
    expect(allHidden.instructions).toBeNull()
    expect(allHidden.allocations).toEqual([])

    // Tier 3: invalid draft suppresses send imperative and returns correction guidance instead of falling back to idle
    const invalid = buildActionPlan(baseInput({ activeRecommendation: rec, hasInvalidDraft: true, invalidMessage: 'Enter a valid amount.' }))
    expect(invalid.hero.kind).toBe('invalid')
    expect(invalid.hero.headline).toBe('Check your payment amounts')
    expect(invalid.instructions?.kind).toBe('invalid')
    expect(invalid.instructions?.headline).toBe('Check your payment amounts')
    expect(invalid.allocations).toEqual([])

    // Tier 3b: unresolved goal suppresses actionable steps without falling back to idle
    const unresolved = buildActionPlan(baseInput({
      goal: { kind: 'by-month', month: '2025-02' },
      goalFailure: { kind: 'impossible', message: 'Cannot reach this date.' },
    }))
    expect(unresolved.hero.kind).toBe('unresolved-goal')
    expect(unresolved.instructions).toBeNull()

    // Updating keeps settled hero + instructions intact so the card height never jumps, while clearing allocations/announcements
    const settled = buildActionPlan(baseInput({ activeRecommendation: rec }))
    const updating = buildActionPlan(baseInput({ activeRecommendation: rec, isUpdating: true }))
    expect(updating.hero.kind).toBe('active')
    expect(updating.hero.updating).toBe(true)
    expect(updating.hero.badge).toEqual({ text: 'Updating…', tone: 'muted' })
    expect(updating.hero.headline).toBe(settled.hero.headline)
    expect(updating.hero.metrics).toEqual(settled.hero.metrics)
    expect(updating.hero.footer).toEqual(settled.hero.footer)
    expect(updating.instructions?.updating).toBe(true)
    expect(updating.allocations).toEqual([])
    expect(updating.announcement).toBe('')
  })

  it('transitions automatically to full payoff when a lump sum covers all included loans and splits partial spillover across multiple loans', () => {
    const loans = [loanA, loanB]
    const fullRec = recommendPayments(loans, { oneTimeCents: 200000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!
    const fullOut = buildActionPlan(baseInput({
      activeRecommendation: fullRec,
      selected: 'one-time',
    }))
    expect(fullOut.hero.kind).toBe('full-payoff')
    expect(fullOut.hero.headline).toBe('Debt-free today')
    expect(fullOut.hero.metrics?.right.label).toBe('Left over')
    expect(fullOut.hero.metrics?.right.value).toBe('$475.00')
    expect(fullOut.instructions?.headline).toBe('Pay off both loans for $1,525')
    expect(fullOut.instructions?.subline).toBe('Only $1,525.00 of your $2,000.00 is needed')
    expect(fullOut.instructions?.notes).toEqual([])
    expect(fullOut.instructions?.steps?.[0]).toMatchObject({
      kind: 'full-payoff',
      label: 'Today · Estimated payoff',
      verb: 'pay-off',
      amountCents: 152500,
    })
    expect(fullOut.allocations).toHaveLength(2)

    // Partial spillover across two $6,000 loans with a $10,000 lump sum
    const gradPlus: LoanRecord = { ...loanA, id: 'grad', name: 'Grad PLUS', principalCents: 600_000, accruedInterestCents: 0, annualRatePercent: 6.8, monthlyPaymentCents: 13_000 }
    const unsubB: LoanRecord = { ...loanB, id: 'unsub', name: 'Direct Unsub B', principalCents: 600_000, accruedInterestCents: 0, annualRatePercent: 5.5, monthlyPaymentCents: 12_000 }
    const spillRec = recommendPayments([gradPlus, unsubB], { oneTimeCents: 1_000_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!
    const spillOut = buildActionPlan(baseInput({
      allSortedLoans: [gradPlus, unsubB],
      includedLoans: [gradPlus, unsubB],
      baselinePortfolio: projectPortfolio([gradPlus, unsubB]),
      activeRecommendation: spillRec,
      selected: 'one-time',
    }))
    expect(spillOut.hero.kind).toBe('active')
    expect(spillOut.hero.footer).toMatchObject({
      kind: 'view-plan',
      label: 'Split $10,000 across 2 loans',
      actionText: 'Details',
      openWhy: false,
    })
    expect(spillOut.instructions?.headline).toBe('Split $10,000 across 2 loans')
    expect(spillOut.instructions?.tradeoffNote).toBeUndefined()
    expect(spillOut.instructions?.steps?.[0]?.recipients).toHaveLength(2)
    expect(spillOut.instructions?.steps?.[0]?.recipients[0]?.paidOff).toBe(true)
    expect(spillOut.instructions?.steps?.[0]?.recipients[1]?.balanceAfterCents).toBe(200_000)
    expect(spillOut.allocations).toEqual([
      { loanId: 'grad', oneTimeCents: 600_000, monthlyCents: 0 },
      { loanId: 'unsub', oneTimeCents: 400_000, monthlyCents: 0 },
    ])
  })

  it('formats pure rollover redirect provenance, manual strategy tradeoffs, and suppresses cleared same-day scheduled notes', () => {
    const finishing: LoanRecord = { ...loanA, id: 'fin', name: 'Loan A', principalCents: 3_500, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 12_000, nextPaymentDate: '2025-02-01' }
    const remaining: LoanRecord = { ...loanB, id: 'rem', name: 'Loan B', principalCents: 50_000, accruedInterestCents: 0, annualRatePercent: 5, monthlyPaymentCents: 10_000, nextPaymentDate: '2025-02-01' }
    const rollRec = recommendPayments([finishing, remaining], {
      oneTimeCents: 0,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: true },
    }).plans.monthly!
    const rollOut = buildActionPlan(baseInput({
      allSortedLoans: [finishing, remaining],
      includedLoans: [finishing, remaining],
      baselinePortfolio: projectPortfolio([finishing, remaining]),
      activeRecommendation: rollRec,
      selected: 'monthly',
    }))
    expect(rollOut.hero.eyebrow).toBe('Rollover plan')
    expect(rollOut.instructions?.headline).toBe('Keep paying $220/mo')
    expect(rollOut.instructions?.notes).toEqual([])
    expect(rollOut.instructions?.steps?.[0]).toMatchObject({
      kind: 'minimums',
      label: 'Minimums',
      headline: 'Keep paying $220/mo',
    })
    expect(rollOut.instructions?.steps?.[1]).toMatchObject({
      kind: 'redirect',
      label: 'Feb 1, 2025 · Redirect',
      headline: 'Redirect $85 to Loan B',
    })

    // Manual Snowball tradeoff vs Auto
    const high: LoanRecord = { ...loanA, id: 'high', name: 'Grad PLUS', principalCents: 600_000, accruedInterestCents: 0, annualRatePercent: 6.8, monthlyPaymentCents: 13_000 }
    const low: LoanRecord = { ...loanB, id: 'low', name: 'Direct Sub C', principalCents: 420_000, accruedInterestCents: 0, annualRatePercent: 4.2, monthlyPaymentCents: 15_500 }
    const snowballRec = recommendPayments([high, low], {
      oneTimeCents: 0,
      extraMonthlyCents: 20_000,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'smallest-balance' }, rollFreedMinimums: true },
    }).plans.monthly!
    const snowballOut = buildActionPlan(baseInput({
      allSortedLoans: [high, low],
      includedLoans: [high, low],
      baselinePortfolio: projectPortfolio([high, low]),
      activeRecommendation: snowballRec,
      selected: 'monthly',
    }))
    expect(snowballOut.hero.eyebrow).toBe('Monthly extra · Snowball · Rollover')
    expect(snowballOut.instructions?.tradeoffNote).toContain('more in projected interest than Save the most interest')
    expect(snowballOut.instructions?.tradeoffNote).toContain('Direct Sub C is paid off')
    expect(snowballOut.instructions?.whyFooter).toEqual({ kind: 'why', label: 'Compare with Save the most interest' })

    // S3: First monthly payment that already includes rollover must NOT duplicate that same date as a second redirect step,
    // and a mixed next redirect shows the full combined amount ($100 extra + $120 redirected = $220) with its breakdown
    const largerRemaining: LoanRecord = { ...remaining, principalCents: 100_000 }
    const mixedRec = recommendPayments([finishing, largerRemaining], {
      oneTimeCents: 0,
      extraMonthlyCents: 10_000,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: true },
    }).plans.monthly!
    const mixedOut = buildActionPlan(baseInput({
      allSortedLoans: [finishing, largerRemaining],
      includedLoans: [finishing, largerRemaining],
      baselinePortfolio: projectPortfolio([finishing, largerRemaining]),
      activeRecommendation: mixedRec,
      selected: 'monthly',
    }))
    expect(mixedOut.instructions?.steps?.[0]).toMatchObject({
      kind: 'monthly',
      label: 'Feb 1, 2025 · First monthly extra',
      headline: 'Send $185 to Loan B',
      breakdown: {
        extraCents: 10_000,
        rolloverCents: 8_500,
        sourceLoanId: 'fin',
        sourceLoanName: 'Loan A',
      },
    })
    expect(mixedOut.instructions?.steps?.filter((s) => s.kind === 'redirect' && s.label.includes('Feb 1, 2025'))).toHaveLength(0)
    expect(mixedOut.instructions?.steps?.[1]).toMatchObject({
      kind: 'redirect',
      label: 'Mar 1, 2025 · Redirect',
      verb: 'send',
      amountCents: 22_000,
      headline: 'Send $220 to Loan B',
      breakdown: {
        extraCents: 10_000,
        rolloverCents: 12_000,
        sourceLoanId: 'fin',
        sourceLoanName: 'Loan A',
      },
    })
    expect(mixedOut.announcement).toContain('Send $185 to Loan B')
    expect(mixedOut.announcement).toContain('Send $220 to Loan B')

    // S5: One-time payment with a rollover redirect step announces both the immediate payment and redirect destination
    const oneTimeRollRec = recommendPayments([finishing, remaining], {
      oneTimeCents: 1_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: true },
    }).plans['one-time']!
    const oneTimeRollOut = buildActionPlan(baseInput({
      allSortedLoans: [finishing, remaining],
      includedLoans: [finishing, remaining],
      baselinePortfolio: projectPortfolio([finishing, remaining]),
      activeRecommendation: oneTimeRollRec,
      selected: 'one-time',
    }))
    expect(oneTimeRollOut.announcement).toContain('Today: Send $10 extra to Loan B.')
    expect(oneTimeRollOut.announcement).toContain('Feb 1, 2025 · Redirect: Redirect $85 to Loan B.')

    // S10: Partial final month with unused rollover reports only the applied redirect amount
    const partialSrc: LoanRecord = { ...loanA, id: 'p-src', name: 'Loan A', principalCents: 5_000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 12_000, nextPaymentDate: '2025-02-01' }
    const smallDest: LoanRecord = { ...loanB, id: 'p-dst', name: 'Loan B', principalCents: 13_000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 10_000, nextPaymentDate: '2025-02-01' }
    const unusedRollRec = recommendPayments([partialSrc, smallDest], {
      oneTimeCents: 0,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: true },
    }).plans.monthly!
    const unusedRollOut = buildActionPlan(baseInput({
      allSortedLoans: [partialSrc, smallDest],
      includedLoans: [partialSrc, smallDest],
      baselinePortfolio: projectPortfolio([partialSrc, smallDest]),
      activeRecommendation: unusedRollRec,
      selected: 'monthly',
    }))
    expect(unusedRollOut.instructions?.steps?.[1]).toMatchObject({
      kind: 'redirect',
      amountCents: 3_000,
      headline: 'Redirect $30 to Loan B',
    })

    // Same-day scheduled payment surfaces as a dedicated scheduled step instead of a footer note
    const dueTodayLoan: LoanRecord = { ...loanA, id: 'due-today', name: 'Loan A', nextPaymentDate: '2025-01-01' }
    const sameDayRec = recommendPayments([dueTodayLoan], {
      oneTimeCents: 10_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      rollFreedMinimums: false,
    }).plans['one-time']!
    const sameDayOut = buildActionPlan(baseInput({
      allSortedLoans: [dueTodayLoan],
      includedLoans: [dueTodayLoan],
      baselinePortfolio: projectPortfolio([dueTodayLoan]),
      activeRecommendation: sameDayRec,
      selected: 'one-time',
    }))
    expect(sameDayOut.instructions?.notes).toEqual([])
    expect(sameDayOut.instructions?.steps).toHaveLength(2)
    expect(sameDayOut.instructions?.steps?.[1]).toMatchObject({
      kind: 'scheduled',
      label: 'Today · Scheduled',
      headline: 'Pay $300 to Loan A',
    })
  })

  it('derives monthly recipients strictly from firstMonthlyPayments including splits and partial first months', () => {
    // Loan B finishes in first month with $100 extra under Avalanche so extra splits across Loan B and Loan A on the same date
    const smallB: LoanRecord = { ...loanB, principalCents: 27000, accruedInterestCents: 0, annualRatePercent: 8, monthlyPaymentCents: 25000, nextPaymentDate: '2025-02-01' }
    const rec = recommendPayments([loanA, smallB], {
      oneTimeCents: 0,
      extraMonthlyCents: 10000,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: false },
    }).plans.monthly!
    expect(rec.firstMonthlyPayments.length).toBeGreaterThan(1)
    const split = buildActionPlan(baseInput({
      allSortedLoans: [loanA, smallB],
      includedLoans: [loanA, smallB],
      activeRecommendation: rec,
      selected: 'monthly',
    }))
    expect(split.hero.footer.label).toBe('Split $100 across 2 loans')
    expect(split.instructions?.headline).toBe('Split $100 across 2 loans')
    expect(split.instructions?.steps?.[0]).toMatchObject({
      kind: 'monthly',
      label: 'Feb 1, 2025 · First monthly extra',
    })
    expect(split.instructions?.steps?.[0]?.recipients).toHaveLength(2)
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
    expect(partial.hero.footer.label).toBe('Send $40 extra to Loan A')
    expect(partial.instructions?.headline).toBe('Send $40 extra to Loan A')
    expect(partial.instructions?.steps?.[0]).toMatchObject({
      kind: 'monthly',
      label: 'Feb 1, 2025 · First monthly extra',
    })
    expect(partial.instructions?.steps?.[0]?.amountPerMonth).toBeUndefined()
  })

  it('separates Today and First monthly extra rows in combined mode and handles full payoff automatically', () => {
    const tinyLoan: LoanRecord = { ...loanA, principalCents: 5000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 2000 }
    const rec = recommendPayments([tinyLoan], { oneTimeCents: 5000, extraMonthlyCents: 10000, date: '2025-01-01', rollFreedMinimums: false }).plans.combined!
    const combined = buildActionPlan(baseInput({
      allSortedLoans: [tinyLoan],
      includedLoans: [tinyLoan],
      activeRecommendation: rec,
      selected: 'combined',
    }))
    expect(combined.hero.kind).toBe('full-payoff')
    expect(combined.instructions?.notes).toEqual([])
    expect(combined.instructions?.steps).toHaveLength(1)
    expect(combined.instructions?.steps?.[0]?.kind).toBe('full-payoff')

    const partialRec = recommendPayments([loanA], { oneTimeCents: 20000, extraMonthlyCents: 10000, date: '2025-01-01', rollFreedMinimums: false }).plans.combined!
    const partialCombined = buildActionPlan(baseInput({
      allSortedLoans: [loanA],
      includedLoans: [loanA],
      activeRecommendation: partialRec,
      selected: 'combined',
    }))
    expect(partialCombined.instructions?.steps).toHaveLength(2)
    expect(partialCombined.instructions?.steps![0]).toMatchObject({ kind: 'today', label: 'Today' })
    expect(partialCombined.instructions?.steps![1]).toMatchObject({ kind: 'monthly', label: 'Monthly', dateLabel: 'Starts Feb 1, 2025' })
  })

  it('shows subset banner on instructions when viewing one-time or monthly subset of a combined input', () => {
    const rec = recommendPayments([loanA], { oneTimeCents: 30000, extraMonthlyCents: 10000, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!
    const out = buildActionPlan(baseInput({
      allSortedLoans: [loanA],
      includedLoans: [loanA],
      activeRecommendation: rec,
      selected: 'one-time',
    }))
    expect(out.instructions?.subsetBanner).toBe('Excluding your $100.00/mo extra')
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
    expect(idleHidden.hero.eyebrow).toContain('1 of 2 loans included')
    expect(idleHidden.hero.headline).toMatch(/^Paid off /)
    expect(idleHidden.hero.headline).not.toContain('Debt-free')
    expect(idleHidden.ordinals['dup-2']).toBe(2)

    const rec = recommendPayments([dup2], { oneTimeCents: 10000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false }).plans['one-time']!
    const activeHidden = buildActionPlan(baseInput({
      allSortedLoans: [dup1, dup2],
      includedLoans: [dup2],
      activeRecommendation: rec,
      selected: 'one-time',
    }))
    expect(activeHidden.hero.headline).toMatch(/^Paid off /)
    expect(activeHidden.hero.headline).not.toContain('Debt-free')
    expect(activeHidden.hero.footer.label).toContain('Direct Loan #2')
    expect(activeHidden.instructions?.headline).toContain('Direct Loan #2')
    expect(activeHidden.announcement).toContain('Included loans paid off')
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
      fullPayoffSource: 'goal',
    }))
    expect(out4.hero.kind).toBe('full-payoff')
    expect(out4.hero.headline).toBe('Debt-free today')
    expect(out4.hero.footer.kind).toBe('view-plan')
    expect(out4.instructions?.steps[0]?.recipients).toHaveLength(4)
    expect(out4.instructions?.whyFooter).toEqual({ kind: 'full-payoff-details', label: 'View all 4 payoff amounts' })
    expect(out4.instructions?.notes).toEqual([])

    const quote2 = payoffToday([loanA, loanB], '2025-01-01')
    const out2 = buildActionPlan(baseInput({
      fullPayoff: { ...quote2, requestedOneTimeCents: quote2.totalCents, requestedMonthlyCents: 0 },
      fullPayoffSource: 'goal',
    }))
    expect(out2.instructions?.steps[0]?.recipients).toHaveLength(2)
    expect(out2.instructions?.whyFooter).toBeUndefined()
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
    expect(idleGrowing.hero.subline).toContain('$150.00 one-time payment is switched off')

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
    expect(outTie.instructions?.tieNote).toBe('One of the lowest-interest options meeting your goal.')

    // Zero minimum baseline, payable monthly plan
    const zeroMin: LoanRecord = { ...loanA, monthlyPaymentCents: 0 }
    const recZero = recommendPayments([zeroMin], { oneTimeCents: 0, extraMonthlyCents: 20000, date: '2025-01-01', rollFreedMinimums: false }).plans.monthly!
    const outZero = buildActionPlan(baseInput({
      allSortedLoans: [zeroMin],
      includedLoans: [zeroMin],
      activeRecommendation: recZero,
      selected: 'monthly',
    }))
    expect(outZero.hero.metrics?.left.label).toBe('Future interest')
    expect(outZero.hero.metrics?.left.caption).toBe('under this plan')
    expect(outZero.instructions?.notes).toEqual([])

    // Idle baseline uses futureInterestCents so owed + future interest === total to repay
    const withAccrued: LoanRecord = { ...loanA, principalCents: 1_000_000, accruedInterestCents: 9_500, annualRatePercent: 5.5, monthlyPaymentCents: 15_000 }
    const idleAccrued = buildActionPlan(baseInput({
      allSortedLoans: [withAccrued],
      includedLoans: [withAccrued],
    }))
    const baseProj = projectPortfolio([withAccrued])!.projection
    if (baseProj.status !== 'paid-off') throw new Error('Expected paid-off baseline')
    expect(idleAccrued.hero.metrics?.left.value).toBe(`$${(baseProj.futureInterestCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`)
    expect(idleAccrued.hero.breakdown?.amountOwedCents).toBe(1_009_500)
    expect(idleAccrued.hero.breakdown?.futureInterestCents).toBe(baseProj.futureInterestCents)
    expect((idleAccrued.hero.breakdown?.amountOwedCents ?? 0) + (idleAccrued.hero.breakdown?.futureInterestCents ?? 0)).toBe(baseProj.totalPaymentsCents)
    expect(idleAccrued.hero.footer.sublabel).toBeUndefined()
  })

  it('includes the payment date for full monthly extras and per-loan split details in announcements', () => {
    const recFull = recommendPayments([loanA, loanB], {
      oneTimeCents: 0,
      extraMonthlyCents: 10000,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: false },
    }).plans.monthly!
    const outFull = buildActionPlan(baseInput({
      activeRecommendation: recFull,
      selected: 'monthly',
    }))
    expect(outFull.instructions?.steps[0]?.isFirstTarget).toBe(true)
    expect(outFull.announcement).toContain('Monthly (Starts Feb 1, 2025): Send $100/mo extra to Loan B first.')

    const smallA: LoanRecord = { ...loanA, principalCents: 15000, accruedInterestCents: 0, monthlyPaymentCents: 10000, annualRatePercent: 8 }
    const recSplit = recommendPayments([smallA, loanB], {
      oneTimeCents: 0,
      extraMonthlyCents: 10000,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: false },
    }).plans.monthly!
    const outSplit = buildActionPlan(baseInput({
      allSortedLoans: [smallA, loanB],
      includedLoans: [smallA, loanB],
      activeRecommendation: recSplit,
      selected: 'monthly',
    }))
    expect(outSplit.instructions?.steps?.[0]?.recipients.length).toBeGreaterThan(1)
    expect(outSplit.announcement).toContain('Feb 1, 2025')
    expect(outSplit.announcement).toContain('to Loan A')
    expect(outSplit.announcement).toContain('to Loan B')
  })

  it('matches breakdown savings copy to actual applied payments and rollover transfers', () => {
    // Combined plan where monthly extra is not needed after today's payment: omits monthly extra
    const shortLoan: LoanRecord = {
      ...loanA,
      principalCents: 34_000,
      accruedInterestCents: 0,
      annualRatePercent: 6,
      monthlyPaymentCents: 30_000,
    }
    const recUnusedMonthly = recommendPayments([shortLoan], {
      oneTimeCents: 10_000,
      extraMonthlyCents: 10_000,
      date: '2025-01-01',
      rollFreedMinimums: false,
    }).plans.combined!
    const outUnusedMonthly = buildActionPlan(baseInput({
      allSortedLoans: [shortLoan],
      includedLoans: [shortLoan],
      activeRecommendation: recUnusedMonthly,
      selected: 'combined',
    }))
    expect(outUnusedMonthly.hero.breakdown?.savingsSummary).toMatch(/^Paying an extra \$100 today saves you /)
    expect(outUnusedMonthly.hero.breakdown?.savingsSummary).not.toContain('a month')

    // Single partial monthly extra payment: describes the actual partial payment, not a recurring monthly budget
    const partialLoan: LoanRecord = {
      ...loanA,
      principalCents: 34_000,
      accruedInterestCents: 0,
      annualRatePercent: 6,
      monthlyPaymentCents: 30_000,
    }
    const recPartialMonthly = recommendPayments([partialLoan], {
      oneTimeCents: 0,
      extraMonthlyCents: 10_000,
      date: '2025-01-01',
      rollFreedMinimums: false,
    }).plans.monthly!
    const outPartialMonthly = buildActionPlan(baseInput({
      allSortedLoans: [partialLoan],
      includedLoans: [partialLoan],
      activeRecommendation: recPartialMonthly,
      selected: 'monthly',
    }))
    expect(outPartialMonthly.hero.breakdown?.savingsSummary).toMatch(/^Paying an extra \$41\.73 saves you /)
    expect(outPartialMonthly.hero.breakdown?.savingsSummary).not.toContain('a month')

    // Mixed one-time + rollover: attributes savings to both today's payment and rolling freed minimums forward
    const fastLoan: LoanRecord = {
      ...loanA,
      id: 'fast',
      name: 'Fast Loan',
      principalCents: 60_000,
      accruedInterestCents: 0,
      annualRatePercent: 5,
      monthlyPaymentCents: 30_000,
    }
    const slowLoan: LoanRecord = {
      ...loanB,
      id: 'slow',
      name: 'Slow Loan',
      principalCents: 1_000_000,
      accruedInterestCents: 0,
      annualRatePercent: 7,
      monthlyPaymentCents: 15_000,
    }
    const recMixedRollover = recommendPayments([fastLoan, slowLoan], {
      oneTimeCents: 500,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: true },
    }).plans['one-time']!
    const outMixedRollover = buildActionPlan(baseInput({
      allSortedLoans: [fastLoan, slowLoan],
      includedLoans: [fastLoan, slowLoan],
      activeRecommendation: recMixedRollover,
      selected: 'one-time',
    }))
    expect(outMixedRollover.hero.breakdown?.savingsSummary).toContain('Paying an extra $5 today and rolling freed minimums forward saves you ')
  })
})
