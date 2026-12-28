import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import LoanOverview, { type WorkspaceTab } from './LoanOverview.vue'

function mockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const mql = {
    get matches() { return matches },
    media: '(min-width: 64rem)',
    onchange: null,
    addEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => { listeners.add(listener) }),
    removeEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => { listeners.delete(listener) }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }
  vi.stubGlobal('matchMedia', vi.fn(() => mql))
  return {
    setMatches(next: boolean) {
      matches = next
      for (const listener of listeners) {
        listener({ matches: next, media: '(min-width: 64rem)' } as MediaQueryListEvent)
      }
    },
    mql,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('LoanOverview responsive navigation and ARIA', () => {
  it('renders mobile ARIA tabs with roving tabindex, manual activation, and hidden inactive panel', async () => {
    mockMatchMedia(false)
    let activeTab: WorkspaceTab = 'plan'
    const wrapper = mount(LoanOverview, {
      attachTo: document.body,
      props: {
        activeTab,
        totalLoanCount: 6,
        includedLoanCount: 4,
        warningLoanCount: 2,
        portfolioRevision: 0,
        'onSelectTab': async (tab: WorkspaceTab) => {
          activeTab = tab
          await wrapper.setProps({ activeTab: tab })
        },
      },
      slots: {
        plan: '<h2 id="action-heading" tabindex="-1">Action</h2>',
        loans: '<h2 id="loans-heading" tabindex="-1">Your loans</h2>',
      },
    })

    const tablist = wrapper.get('[role="tablist"]')
    const planTab = wrapper.get<HTMLButtonElement>('#tab-plan')
    const loansTab = wrapper.get<HTMLButtonElement>('#tab-loans')
    expect(planTab.attributes('aria-selected')).toBe('true')
    expect(loansTab.attributes('aria-selected')).toBe('false')
    expect(loansTab.text()).toContain('(4/6)')
    expect(loansTab.text()).toContain('2 loans need attention')
    expect(wrapper.get('#panel-plan').attributes('role')).toBe('tabpanel')
    expect(wrapper.get('#panel-plan').attributes('hidden')).toBeUndefined()
    expect(wrapper.get('#panel-loans').attributes('hidden')).toBeDefined()

    // Roving focus moves without immediately activating (manual activation)
    planTab.element.focus()
    await tablist.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(loansTab.element)
    expect(loansTab.attributes('tabindex')).toBe('0')
    expect(activeTab).toBe('plan')

    // Pressing Enter activates the focused Loans tab
    await tablist.trigger('keydown', { key: 'Enter' })
    await wrapper.vm.$nextTick()
    expect(activeTab).toBe('loans')
    expect(wrapper.emitted('beforeLeavePlan')).toHaveLength(1)
    expect(wrapper.get('#panel-loans').attributes('hidden')).toBeUndefined()
    expect(wrapper.get('#panel-plan').attributes('hidden')).toBeDefined()

    wrapper.unmount()
  })

  it('strips tab semantics on desktop and preserves focus across breakpoint transitions', async () => {
    const media = mockMatchMedia(false)
    const wrapper = mount(LoanOverview, {
      attachTo: document.body,
      props: {
        activeTab: 'loans',
        totalLoanCount: 6,
        includedLoanCount: 6,
        warningLoanCount: 0,
        portfolioRevision: 0,
      },
      slots: {
        plan: '<h2 id="action-heading" tabindex="-1">Action</h2>',
        loans: '<h2 id="loans-heading" tabindex="-1">Your loans</h2><button id="loan-btn" type="button">Edit</button>',
      },
    })

    // Focus Loans tab then widen to desktop: focus transfers cleanly to #loans-heading
    wrapper.get<HTMLButtonElement>('#tab-loans').element.focus()
    media.setMatches(true)
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false)
    expect(wrapper.get('#panel-plan').attributes('role')).toBeUndefined()
    expect(wrapper.get('#panel-loans').attributes('hidden')).toBeUndefined()
    expect(wrapper.find('.back-to-plan-button').exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('#loans-heading').element)

    // Focus inside Plan panel then narrow back to mobile: selects Plan tab and cleans up hidden Loans panel
    wrapper.get<HTMLElement>('#action-heading').element.focus()
    media.setMatches(false)
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('selectTab')?.at(-1)).toEqual(['plan'])
    expect(wrapper.emitted('beforeLeaveLoans')).toHaveLength(1)
    wrapper.unmount()
  })

  it('restores Plan scroll when unchanged and jumps to Action Card when portfolio changed on Loans', async () => {
    mockMatchMedia(false)
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 320 })

    const wrapper = mount(LoanOverview, {
      attachTo: document.body,
      props: {
        activeTab: 'plan',
        totalLoanCount: 2,
        includedLoanCount: 2,
        warningLoanCount: 0,
        portfolioRevision: 1,
        'onSelectTab': async (tab: WorkspaceTab) => { await wrapper.setProps({ activeTab: tab }) },
      },
      slots: {
        plan: '<h2 id="action-heading" tabindex="-1">Action</h2>',
        loans: '<h2 id="loans-heading" tabindex="-1">Your loans</h2>',
      },
    })

    // Leave Plan at y=320 -> switch to Loans
    await wrapper.get('#tab-loans').trigger('click')
    await wrapper.vm.$nextTick()
    // Return to Plan without portfolio changes -> restores y=320
    await wrapper.get('#tab-plan').trigger('click')
    await wrapper.vm.$nextTick()
    expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 320, behavior: 'auto' })

    // Leave Plan again, commit a change (portfolioRevision++), then return -> jumps to top & focuses #action-heading
    await wrapper.get('#tab-loans').trigger('click')
    await wrapper.vm.$nextTick()
    await wrapper.setProps({ portfolioRevision: 2 })
    await wrapper.get('#tab-plan').trigger('click')
    await wrapper.vm.$nextTick()
    expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' })
    expect(document.activeElement).toBe(wrapper.get('#action-heading').element)

    wrapper.unmount()
  })
})
