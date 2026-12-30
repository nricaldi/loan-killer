import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { PortableLoan } from '../storage/loanStorage'
import ImportPreviewDialog from './ImportPreviewDialog.vue'

const importedLoans: PortableLoan[] = [
  {
    name: 'Direct Loan A',
    type: 'unsubsidized',
    principalCents: 1_000_000,
    accruedInterestCents: 25_000,
    annualRatePercent: 5.5,
    monthlyPaymentCents: 15_000,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-01',
    dueDay: 1,
  },
  {
    name: 'Grad PLUS',
    type: 'unsubsidized',
    principalCents: 500_000,
    accruedInterestCents: 0,
    annualRatePercent: 6.8,
    monthlyPaymentCents: 10_000,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-15',
    dueDay: 15,
  },
]

afterEach(() => {
  document.body.style.overflow = ''
})

describe('ImportPreviewDialog', () => {
  it('shows count, combined balance, scannable loan list, and Import N loans when starting empty', async () => {
    const wrapper = mount(ImportPreviewDialog, {
      props: {
        open: true,
        source: 'link',
        loans: importedLoans,
        errorMessage: null,
        existingLoanCount: 0,
      },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="import-summary"]').text()).toContain('2 loans')
    expect(wrapper.get('[data-testid="import-combined-balance"]').text()).toBe('$15,250.00')
    expect(wrapper.findAll('[data-testid="import-preview-item"]')).toHaveLength(2)
    expect(wrapper.text()).toContain('Direct Loan A')
    expect(wrapper.text()).toContain('5.5% APR')
    expect(wrapper.text()).toContain('$150.00/mo min')
    expect(wrapper.get('[data-testid="import-confirm-empty"]').text()).toBe('Import 2 loans')
    expect(wrapper.find('[data-testid="import-confirm-add"]').exists()).toBe(false)

    await wrapper.get('[data-testid="import-confirm-empty"]').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([['replace']])
    wrapper.unmount()
  })

  it('offers Add vs Replace when existing loans are present and focuses the non-destructive Add action', async () => {
    const wrapper = mount(ImportPreviewDialog, {
      props: {
        open: true,
        source: 'file',
        loans: importedLoans,
        errorMessage: null,
        existingLoanCount: 3,
      },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="import-existing-notice"]').text()).toContain('3 loans')
    expect(wrapper.get('[data-testid="import-confirm-replace"]').text()).toBe('Replace current loans (3)')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="import-confirm-add"]').element)

    await wrapper.get('[data-testid="import-confirm-add"]').trigger('click')
    await wrapper.get('[data-testid="import-confirm-replace"]').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([['add'], ['replace']])

    await wrapper.get('[data-testid="import-cancel"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('renders a clear error state and closes on Escape or Close button', async () => {
    const wrapper = mount(ImportPreviewDialog, {
      props: {
        open: true,
        source: 'link',
        loans: null,
        errorMessage: 'This share link appears corrupted or incomplete.',
        existingLoanCount: 1,
      },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="import-error"]').text()).toContain('corrupted or incomplete')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="import-close"]').element)
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('disables Add when combining loans would exceed the 100-loan transfer limit', async () => {
    const wrapper = mount(ImportPreviewDialog, {
      props: {
        open: true,
        source: 'file',
        loans: importedLoans,
        errorMessage: null,
        existingLoanCount: 99,
      },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.get<HTMLButtonElement>('[data-testid="import-confirm-add"]').element.disabled).toBe(true)
    expect(wrapper.get('[data-testid="import-existing-notice"]').text()).toContain('100-loan limit')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="import-cancel"]').element)
    wrapper.unmount()
  })
})
