import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoanRecord } from '../domain/portfolio'
import { buildShareUrl, exportLoansToJson } from '../storage/loanTransfer'
import LoanTransferDialog from './LoanTransferDialog.vue'

const sampleLoans: LoanRecord[] = [
  {
    id: 'loan-1',
    fromExample: false,
    name: 'Direct Loan 01',
    type: 'unsubsidized',
    principalCents: 1_200_000,
    accruedInterestCents: 5_000,
    annualRatePercent: 5.25,
    monthlyPaymentCents: 18_000,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-01',
    dueDay: 1,
  },
]

afterEach(() => {
  document.body.style.overflow = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('LoanTransferDialog', () => {
  it('shares via navigator.share on mobile, ignores AbortError silently, and supports Copy link', async () => {
    const shareMock = vi.fn()
      .mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
      .mockResolvedValueOnce(undefined)
    const writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { configurable: true, value: shareMock })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: writeTextMock } })

    const wrapper = mount(LoanTransferDialog, {
      props: { open: true, loans: sampleLoans },
      attachTo: document.body,
    })
    await vi.waitFor(() => {
      expect(wrapper.get<HTMLButtonElement>('[data-testid="native-share-link"]').element.disabled).toBe(false)
    })

    expect(wrapper.get('#transfer-dialog-title').text()).toBe('Share or back up loans')
    expect(wrapper.text()).not.toContain('stays in your browser')
    expect(wrapper.text()).not.toContain('no account or server')

    // First tap: AbortError is handled silently
    await wrapper.get('[data-testid="native-share-link"]').trigger('click')
    await flushPromises()
    expect(shareMock).toHaveBeenCalledTimes(1)
    expect(shareMock.mock.calls[0]?.[0]?.url).toContain('#import=')
    expect(wrapper.find('[data-testid="transfer-status"]').exists()).toBe(false)

    // Second tap: native share succeeds
    await wrapper.get('[data-testid="native-share-link"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="transfer-status"]').text()).toBe('Link shared.')

    // Explicit Copy link button always copies to clipboard
    await wrapper.get('[data-testid="copy-share-link"]').trigger('click')
    await flushPromises()
    expect(writeTextMock).toHaveBeenCalledTimes(1)
    expect(writeTextMock.mock.calls[0]?.[0]).toContain('#import=')
    expect(wrapper.get('[data-testid="transfer-status"]').text()).toBe('Link copied.')

    wrapper.unmount()
  })

  it('reveals a selectable manual-copy input when clipboard access is blocked', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')) },
    })

    const wrapper = mount(LoanTransferDialog, {
      props: { open: true, loans: sampleLoans },
      attachTo: document.body,
    })
    await vi.waitFor(() => {
      expect(wrapper.get<HTMLButtonElement>('[data-testid="copy-share-link"]').element.disabled).toBe(false)
    })

    expect(wrapper.find('[data-testid="native-share-link"]').exists()).toBe(false)
    await wrapper.get('[data-testid="copy-share-link"]').trigger('click')
    await flushPromises()
    const manualInput = wrapper.get<HTMLInputElement>('[data-testid="manual-share-input"]')
    expect(manualInput.element.value).toContain('#import=')
    wrapper.unmount()
  })

  it('downloads a versioned JSON backup file cleanly', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:loan-backup')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    const wrapper = mount(LoanTransferDialog, {
      props: { open: true, loans: sampleLoans },
      attachTo: document.body,
    })
    await flushPromises()

    await wrapper.get('[data-testid="download-json-button"]').trigger('click')
    expect(createUrl).toHaveBeenCalledTimes(1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="transfer-status"]').text()).toContain('Downloaded loan-killer-loans-')
    revokeUrl.mockRestore()
    wrapper.unmount()
  })

  it('imports from pasted JSON or share link and shows inline errors for invalid input', async () => {
    const wrapper = mount(LoanTransferDialog, {
      props: { open: true, loans: [], mode: 'import' },
      attachTo: document.body,
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="copy-share-link"]').exists()).toBe(false)
    await wrapper.get('[data-testid="paste-import-textarea"]').setValue('{ bad json')
    await wrapper.get('[data-testid="preview-paste-import"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="transfer-import-error"]').text()).toContain('JSON backup')
    expect(wrapper.emitted('importReady')).toBeUndefined()

    const shareBuilt = await buildShareUrl(sampleLoans, 'https://loankiller.app/')
    if (!shareBuilt.ok) throw new Error('Expected share url')
    await wrapper.get('[data-testid="paste-import-textarea"]').setValue(shareBuilt.url)
    await wrapper.get('[data-testid="preview-paste-import"]').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.emitted('importReady')).toHaveLength(1)
    })
    expect(wrapper.emitted('importReady')?.[0]?.[0]).toMatchObject({
      source: 'link',
      loans: [expect.objectContaining({ name: 'Direct Loan 01' })],
    })

    // Also supports JSON file upload
    const jsonText = exportLoansToJson(sampleLoans)
    const file = new File([jsonText], 'backup.json', { type: 'application/json' })
    const inputEl = wrapper.get<HTMLInputElement>('[data-testid="import-file-input"]').element
    Object.defineProperty(inputEl, 'files', { configurable: true, value: [file] })
    await wrapper.get('[data-testid="import-file-input"]').trigger('change')
    await vi.waitFor(() => {
      expect(wrapper.emitted('importReady')).toHaveLength(2)
    })
    expect(wrapper.emitted('importReady')?.[1]?.[0]).toMatchObject({
      source: 'file',
      loans: [expect.objectContaining({ name: 'Direct Loan 01' })],
    })

    wrapper.unmount()
  })

  it('disables JSON download and surfaces an error if backup preparation fails, and ignores stale file reads after closing', async () => {
    const tooManyLoans = Array.from({ length: 101 }, (_, i) => ({
      ...sampleLoans[0]!,
      id: `loan-${i}`,
      name: `Loan ${i}`,
    }))
    const wrapper = mount(LoanTransferDialog, {
      props: { open: true, loans: tooManyLoans },
      attachTo: document.body,
    })
    await flushPromises()

    expect(wrapper.get<HTMLButtonElement>('[data-testid="download-json-button"]').element.disabled).toBe(true)
    expect(wrapper.get('[data-testid="backup-export-error"]').text()).toContain('100 loans')

    // Start a delayed file read, then close the dialog before it resolves
    let resolveText!: (value: string) => void
    const delayedFile = new File(['{}'], 'slow.json', { type: 'application/json' })
    delayedFile.text = () => new Promise<string>((resolve) => { resolveText = resolve })
    const inputEl = wrapper.get<HTMLInputElement>('[data-testid="import-file-input"]').element
    Object.defineProperty(inputEl, 'files', { configurable: true, value: [delayedFile] })
    await wrapper.get('[data-testid="import-file-input"]').trigger('change')

    await wrapper.setProps({ open: false })
    resolveText(exportLoansToJson(sampleLoans))
    await flushPromises()
    expect(wrapper.emitted('importReady')).toBeUndefined()
    wrapper.unmount()
  })

  it('skips controls inside collapsed disclosures when wrapping Shift+Tab from the dialog', async () => {
    const wrapper = mount(LoanTransferDialog, {
      props: { open: true, loans: sampleLoans },
      attachTo: document.body,
    })
    await flushPromises()

    const dialog = wrapper.get('dialog')
    const summary = wrapper.get<HTMLElement>('.import-summary')
    expect(document.activeElement).toBe(dialog.element)

    await dialog.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(summary.element)
    wrapper.unmount()
  })
})
