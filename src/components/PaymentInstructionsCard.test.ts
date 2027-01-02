import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PaymentInstructionsCard from './PaymentInstructionsCard.vue'
import type { PaymentInstructionsModel } from '../presenters/actionPlan'

function makeModel(overrides: Partial<PaymentInstructionsModel> = {}): PaymentInstructionsModel {
  return {
    kind: 'active',
    eyebrow: 'Payment plan',
    headline: 'Send $300 extra to Direct Unsub A',
    steps: [
      {
        kind: 'today',
        label: 'Today',
        verb: 'send-extra',
        amountCents: 30_000,
        headline: 'Send $300 extra to Direct Unsub A',
        recipients: [{ loanId: 'loan-a', loanName: 'Direct Unsub A', amountCents: 30_000 }],
      },
    ],
    notes: [],
    ...overrides,
  }
}

describe('PaymentInstructionsCard', () => {
  it('renders single-step extra payment with clickable loan link, Why? trigger, and no footer meta', async () => {
    const wrapper = mount(PaymentInstructionsCard, {
      props: {
        model: makeModel(),
        canOpenWhy: true,
      },
    })

    expect(wrapper.get('#payment-plan-heading').text()).toBe('Payment plan')
    expect(wrapper.find('[data-testid="payment-plan-meta"]').exists()).toBe(false)
    expect(wrapper.findAll('.plan-step')).toHaveLength(1)
    expect(wrapper.get('.step-when').text()).toContain('Today')
    expect(wrapper.get('.step-line').text()).toContain('Send $300 extra to Direct Unsub A')

    await wrapper.get('.loan-link').trigger('click')
    expect(wrapper.emitted('inspectLoan')).toEqual([['loan-a']])

    await wrapper.get('[data-testid="payment-plan-why-trigger"]').trigger('click')
    expect(wrapper.emitted('openWhy')).toHaveLength(1)
  })

  it('encapsulates combined Today and Monthly steps in a single ordered list with Pays off and start date', () => {
    const wrapper = mount(PaymentInstructionsCard, {
      props: {
        model: makeModel({
          headline: 'Your two-part payment plan',
          steps: [
            {
              kind: 'today',
              label: 'Today',
              verb: 'send-extra',
              amountCents: 30_000,
              paysOffBadge: 'Pays off',
              headline: 'Send $300 extra to Direct Unsub A',
              recipients: [{ loanId: 'loan-a', loanName: 'Direct Unsub A', amountCents: 30_000, paidOff: true }],
            },
            {
              kind: 'monthly',
              label: 'Monthly',
              dateLabel: 'Starts May 1, 2026',
              verb: 'send-extra',
              amountCents: 10_000,
              amountPerMonth: true,
              isFirstTarget: true,
              headline: 'Send $100/mo extra to Direct Sub B first',
              recipients: [{ loanId: 'loan-b', loanName: 'Direct Sub B', amountCents: 10_000 }],
            },
          ],
        }),
      },
    })

    const steps = wrapper.findAll('ol.plan-list > li.plan-step')
    expect(steps).toHaveLength(2)
    expect(steps[0]!.text()).toContain('Pays off')
    expect(steps[1]!.text()).toContain('Starts May 1, 2026')
    expect(steps[1]!.text()).toContain('Direct Sub B first')
  })

  it('renders multi-loan spillover splits and rollover breakdowns with clickable loan links', async () => {
    const wrapper = mount(PaymentInstructionsCard, {
      props: {
        model: makeModel({
          steps: [
            {
              kind: 'today',
              label: 'Today',
              verb: 'split',
              amountCents: 250_000,
              scopeLabel: '2 loans',
              headline: 'Split $2,500 across 2 loans',
              recipients: [
                { loanId: 'loan-a', loanName: 'Direct Unsubsidized Loan 01 #1', amountCents: 180_000, paidOff: true },
                { loanId: 'loan-b', loanName: 'Direct Unsubsidized Loan 01 #2', amountCents: 70_000 },
              ],
            },
            {
              kind: 'monthly',
              label: 'Feb 1, 2025 · First monthly extra',
              verb: 'send',
              amountCents: 18_500,
              headline: 'Send $185 to Direct Sub B',
              breakdown: {
                extraCents: 10_000,
                rolloverCents: 8_500,
                sourceLoanId: 'loan-a',
                sourceLoanName: 'Direct Unsub A',
              },
              recipients: [{ loanId: 'loan-b', loanName: 'Direct Sub B', amountCents: 18_500 }],
            },
          ],
        }),
      },
    })

    expect(wrapper.findAll('.split-list li')).toHaveLength(2)
    expect(wrapper.get('.split-list').text()).toContain('$1,800')
    expect(wrapper.get('.split-list').text()).toContain('Pays off')
    expect(wrapper.get('.step-parts').text()).toContain('$100 extra')
    expect(wrapper.get('.step-parts').text()).toContain('$85 from Direct Unsub A')

    await wrapper.get('.step-parts .loan-link').trigger('click')
    expect(wrapper.emitted('inspectLoan')).toEqual([['loan-a']])
  })

  it('marks aria-busy and is-updating while recalculating', () => {
    const wrapper = mount(PaymentInstructionsCard, {
      props: {
        model: makeModel({ updating: true }),
      },
    })

    const card = wrapper.get('[data-testid="payment-plan-card"]')
    expect(card.classes()).toContain('is-updating')
    expect(card.attributes('aria-busy')).toBe('true')
  })

  it('supports a dynamic goal header, updating pill, surplus banner, and tradeoff notes', () => {
    const wrapper = mount(PaymentInstructionsCard, {
      props: {
        model: makeModel({
          kind: 'full-payoff',
          updating: true,
          subline: 'Only $1,525.00 of your $2,000.00 is needed',
          tradeoffNote: 'Matches the lowest projected interest and payoff date.',
        }),
        canOpenWhy: true,
        goalTitle: 'To pay off by Oct 2032',
      },
    })

    expect(wrapper.get('#payment-plan-heading').text()).toBe('To pay off by Oct 2032')
    expect(wrapper.get('[data-testid="payment-plan-updating"]').text()).toBe('Updating…')
    expect(wrapper.get('[data-testid="payment-plan-surplus"]').text()).toContain('Only $1,525.00 of your $2,000.00 is needed')
    expect(wrapper.get('[data-testid="payment-plan-tradeoff"]').text()).toContain('Matches the lowest projected interest')
    expect(wrapper.get('[data-testid="payment-plan-why-trigger"]').attributes('aria-label')).toBe('Why this payment plan?')
  })
})
