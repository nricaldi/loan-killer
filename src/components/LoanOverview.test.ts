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
  it('renders mobile 3-tab ARIA bar (Home | Explore | Loans) with roving tabindex and hidden inactive panels', async () => {
    mockMatchMedia(false)
    let activeTab: WorkspaceTab = 'home'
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
        home: '<h2 id="home-heading" tabindex="-1">Home</h2>',
        explore: '<h2 id="action-heading" tabindex="-1">Explore</h2>',
        loans: '<h2 id="loans-heading" tabindex="-1">Your loans</h2>',
      },
    })

    const tablist = wrapper.get('[role="tablist"]')
    const homeTab = wrapper.get<HTMLButtonElement>('#tab-home')
    const exploreTab = wrapper.get<HTMLButtonElement>('#tab-explore')
    const loansTab = wrapper.get<HTMLButtonElement>('#tab-loans')

    expect(homeTab.attributes('aria-selected')).toBe('true')
    expect(exploreTab.attributes('aria-selected')).toBe('false')
    expect(loansTab.attributes('aria-selected')).toBe('false')
    expect(loansTab.text()).toContain('(4/6)')
    expect(loansTab.text()).toContain('2 loans need attention')

    expect(wrapper.get('#panel-home').attributes('hidden')).toBeUndefined()
    expect(wrapper.get('#panel-explore').attributes('hidden')).toBeDefined()
    expect(wrapper.get('#panel-loans').attributes('hidden')).toBeDefined()

    // Roving focus cycles Home -> Explore -> Loans without activating yet
    homeTab.element.focus()
    await tablist.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(exploreTab.element)
    expect(activeTab).toBe('home')

    await tablist.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(loansTab.element)
    expect(loansTab.attributes('tabindex')).toBe('0')

    // Pressing Enter activates Loans
    await tablist.trigger('keydown', { key: 'Enter' })
    await wrapper.vm.$nextTick()
    expect(activeTab).toBe('loans')
    expect(wrapper.get('#panel-loans').attributes('hidden')).toBeUndefined()
    expect(wrapper.get('#panel-home').attributes('hidden')).toBeDefined()

    // Switching to Explore then leaving emits beforeLeaveExplore
    await exploreTab.trigger('click')
    await wrapper.vm.$nextTick()
    expect(activeTab).toBe('explore')
    await homeTab.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('beforeLeaveExplore')).toHaveLength(1)

    wrapper.unmount()
  })

  it('switches to a desktop 2-way Home | Explore toggle with persistent Loans column and preserves focus across breakpoints', async () => {
    const media = mockMatchMedia(false)
    let activeTab: WorkspaceTab = 'loans'
    const wrapper = mount(LoanOverview, {
      attachTo: document.body,
      props: {
        activeTab,
        totalLoanCount: 6,
        includedLoanCount: 6,
        warningLoanCount: 0,
        portfolioRevision: 0,
        'onSelectTab': async (tab: WorkspaceTab) => {
          activeTab = tab
          await wrapper.setProps({ activeTab: tab })
        },
      },
      slots: {
        home: '<h2 id="home-heading" tabindex="-1">Home</h2>',
        explore: '<h2 id="action-heading" tabindex="-1">Explore</h2>',
        loans: '<h2 id="loans-heading" tabindex="-1">Your loans</h2><button id="loan-btn" type="button">Edit</button>',
      },
    })

    // Focus Loans tab then widen to desktop: Loans becomes permanent column, focus moves to #loans-heading
    wrapper.get<HTMLButtonElement>('#tab-loans').element.focus()
    media.setMatches(true)
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('#tab-loans').exists()).toBe(false)
    expect(wrapper.find('#desktop-tab-home').exists()).toBe(true)
    expect(wrapper.find('#desktop-tab-explore').exists()).toBe(true)
    expect(wrapper.get('#panel-loans').attributes('role')).toBeUndefined()
    expect(wrapper.get('#panel-loans').attributes('hidden')).toBeUndefined()
    expect(wrapper.get('#panel-home').attributes('hidden')).toBeUndefined()
    expect(wrapper.find('.back-to-plan-button').exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('#loans-heading').element)

    // Switch to Explore on desktop
    await wrapper.get('#desktop-tab-explore').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('#panel-explore').attributes('hidden')).toBeUndefined()
    expect(wrapper.get('#panel-home').attributes('hidden')).toBeDefined()

    // Focus inside Explore then narrow back to mobile: stays on Explore tab and hides Loans
    wrapper.get<HTMLElement>('#action-heading').element.focus()
    media.setMatches(false)
    await wrapper.vm.$nextTick()
    expect(activeTab).toBe('explore')
    expect(wrapper.emitted('beforeLeaveLoans')).toHaveLength(1)
    wrapper.unmount()
  })

  it('restores Home scroll when unchanged and jumps to Home heading when portfolio changed on Loans', async () => {
    mockMatchMedia(false)
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 320 })

    const wrapper = mount(LoanOverview, {
      attachTo: document.body,
      props: {
        activeTab: 'home',
        totalLoanCount: 2,
        includedLoanCount: 2,
        warningLoanCount: 0,
        portfolioRevision: 1,
        'onSelectTab': async (tab: WorkspaceTab) => { await wrapper.setProps({ activeTab: tab }) },
      },
      slots: {
        home: '<h2 id="home-heading" tabindex="-1">Home</h2>',
        explore: '<h2 id="action-heading" tabindex="-1">Explore</h2>',
        loans: '<h2 id="loans-heading" tabindex="-1">Your loans</h2>',
      },
    })

    // Leave Home at y=320 -> switch to Loans
    await wrapper.get('#tab-loans').trigger('click')
    await wrapper.vm.$nextTick()
    // Return to Home without portfolio changes -> restores y=320
    await wrapper.get('#tab-home').trigger('click')
    await wrapper.vm.$nextTick()
    expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 320, behavior: 'auto' })

    // Leave Home again, commit a change (portfolioRevision++), then return -> jumps to top & focuses #home-heading
    await wrapper.get('#tab-loans').trigger('click')
    await wrapper.vm.$nextTick()
    await wrapper.setProps({ portfolioRevision: 2 })
    await wrapper.get('#tab-home').trigger('click')
    await wrapper.vm.$nextTick()
    expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' })
    expect(document.activeElement).toBe(wrapper.get('#home-heading').element)

    wrapper.unmount()
  })
})
