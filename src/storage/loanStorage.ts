import { parseDate } from '../domain/dates'
import { validateLoan, type Loan } from '../domain/loan'
import { validatePortfolio, type LoanRecord } from '../domain/portfolio'

export const LOAN_STORAGE_KEY = 'loan-killer.loans'
const LEGACY_STORAGE_VERSION = 1
const STORAGE_VERSION = 2

export type LoanStorageIssue = 'load-error' | 'save-error' | 'conflict'
export type StorageAccess = () => Pick<Storage, 'getItem' | 'setItem'>
export type PortableLoan = Loan & { dueDay: number }

export interface LoadedLoans {
  loans: LoanRecord[]
  raw: string | null
  issue: LoanStorageIssue | null
}

type SaveResult = { ok: true; raw: string } | { ok: false; issue: LoanStorageIssue }

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readLoanFields(value: unknown, requireDueDay: boolean): PortableLoan {
  if (!isObject(value)
    || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80
    || (value.type !== 'subsidized' && value.type !== 'unsubsidized')
    || typeof value.principalCents !== 'number'
    || typeof value.accruedInterestCents !== 'number'
    || typeof value.annualRatePercent !== 'number'
    || typeof value.monthlyPaymentCents !== 'number'
    || typeof value.balanceDate !== 'string'
    || typeof value.nextPaymentDate !== 'string') {
    throw new Error('Invalid saved loan.')
  }
  const parsedNextPayment = parseDate(value.nextPaymentDate)
  if (!parsedNextPayment) throw new Error('Invalid saved payment date.')
  let dueDay: number
  if (requireDueDay) {
    if (typeof value.dueDay !== 'number') throw new Error('Invalid saved due day.')
    dueDay = value.dueDay
  } else if (value.dueDay !== undefined) {
    if (typeof value.dueDay !== 'number') throw new Error('Invalid saved due day.')
    dueDay = value.dueDay
  } else {
    dueDay = parsedNextPayment.getUTCDate()
  }
  const loan: PortableLoan = {
    name: value.name,
    type: value.type,
    principalCents: value.principalCents,
    accruedInterestCents: value.accruedInterestCents,
    annualRatePercent: value.annualRatePercent,
    monthlyPaymentCents: value.monthlyPaymentCents,
    balanceDate: value.balanceDate,
    nextPaymentDate: value.nextPaymentDate,
    dueDay,
  }
  validateLoan(loan)
  if (Number(loan.annualRatePercent.toFixed(4)) !== loan.annualRatePercent) throw new Error('Invalid saved interest rate precision.')
  return loan
}

function readLoan(value: unknown, requireDueDay: boolean): LoanRecord {
  if (!isObject(value)
    || typeof value.id !== 'string' || !value.id.trim() || value.id.length > 128
    || typeof value.fromExample !== 'boolean') {
    throw new Error('Invalid saved loan.')
  }
  return {
    id: value.id,
    fromExample: value.fromExample,
    ...readLoanFields(value, requireDueDay),
  }
}

function readLoanList(value: unknown, requireDueDay: boolean): LoanRecord[] {
  if (!Array.isArray(value)) throw new Error('Invalid saved loan list.')
  const loans = value.map((item) => readLoan(item, requireDueDay))
  validatePortfolio(loans)
  return loans
}

export function decodeLoans(raw: string): LoanRecord[] {
  const data: unknown = JSON.parse(raw)
  if (!isObject(data)) throw new Error('Unsupported saved loan format.')
  if (data.version === LEGACY_STORAGE_VERSION) return readLoanList(data.loans, false)
  if (data.version === STORAGE_VERSION) return readLoanList(data.loans, true)
  throw new Error('Unsupported saved loan format.')
}

export function encodeLoans(loans: readonly LoanRecord[]): string {
  return JSON.stringify({ version: STORAGE_VERSION, loans: readLoanList(loans, false) })
}

const browserStorage: StorageAccess = () => window.localStorage

export function loadLoans(access: StorageAccess = browserStorage): LoadedLoans {
  let raw: string | null = null
  try {
    raw = access().getItem(LOAN_STORAGE_KEY)
    return { loans: raw === null ? [] : decodeLoans(raw), raw, issue: null }
  } catch {
    return { loans: [], raw, issue: 'load-error' }
  }
}

export function saveLoans(
  loans: readonly LoanRecord[],
  expectedRaw: string | null,
  replaceSavedCopy = false,
  access: StorageAccess = browserStorage,
): SaveResult {
  try {
    const raw = encodeLoans(loans)
    const storage = access()
    // Another tab may have saved a newer list since this tab last loaded or saved.
    if (!replaceSavedCopy && storage.getItem(LOAN_STORAGE_KEY) !== expectedRaw) return { ok: false, issue: 'conflict' }
    storage.setItem(LOAN_STORAGE_KEY, raw)
    return { ok: true, raw }
  } catch {
    return { ok: false, issue: 'save-error' }
  }
}
