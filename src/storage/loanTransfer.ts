import { today } from '../domain/dates'
import type { Loan } from '../domain/loan'
import type { LoanRecord } from '../domain/portfolio'
import { readLoanFields, type PortableLoan } from './loanStorage'

export const SHARE_HASH_PREFIX = '#import='
export const BACKUP_APP_ID = 'loan-killer'
export const BACKUP_SCHEMA_VERSION = 2
const LEGACY_BACKUP_SCHEMA_VERSION = 1

export const MAX_TRANSFER_LOANS = 100
export const MAX_SHARE_URL_LENGTH = 4_000
export const MAX_SHARE_PAYLOAD_CHARS = 16_000
export const MAX_DECOMPRESSED_BYTES = 128 * 1024
export const MAX_BACKUP_BYTES = 512 * 1024

export type LoanTransferErrorCode =
  | 'empty'
  | 'too-many-loans'
  | 'too-large'
  | 'unsupported-version'
  | 'invalid-format'
  | 'invalid-loan'
  | 'unsupported-compression'

export type TransferParseResult =
  | { ok: true; loans: PortableLoan[] }
  | { ok: false; code: LoanTransferErrorCode; message: string }

export type SharePayloadResult =
  | { ok: true; payload: string; compressed: boolean }
  | { ok: false; code: 'empty' | 'too-many-loans' | 'invalid-loan'; message: string }

export type ShareUrlResult =
  | { ok: true; url: string; payload: string; compressed: boolean }
  | { ok: false; code: 'empty' | 'too-many-loans' | 'too-large' | 'invalid-loan'; message: string }

export interface LoanBackupDocument {
  app: typeof BACKUP_APP_ID
  version: typeof BACKUP_SCHEMA_VERSION
  exportedAt: string
  loans: PortableLoan[]
}

type CompactLoanTuple = [
  name: string,
  typeCode: 0 | 1,
  principalCents: number,
  accruedInterestCents: number,
  annualRatePercent: number,
  monthlyPaymentCents: number,
  balanceDate: string,
  nextPaymentDate: string,
  dueDay: number,
]

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toPortableLoans(loans: readonly Loan[]): { ok: true; loans: PortableLoan[] } | { ok: false; code: 'empty' | 'too-many-loans' | 'invalid-loan'; message: string } {
  if (loans.length === 0) {
    return { ok: false, code: 'empty', message: 'Add at least one loan before sharing or exporting.' }
  }
  if (loans.length > MAX_TRANSFER_LOANS) {
    return {
      ok: false,
      code: 'too-many-loans',
      message: `Only up to ${MAX_TRANSFER_LOANS} loans can be shared or exported at once.`,
    }
  }
  const portable: PortableLoan[] = []
  for (const loan of loans) {
    try {
      portable.push(readLoanFields(loan, false))
    } catch {
      return { ok: false, code: 'invalid-loan', message: 'One or more loans have invalid details.' }
    }
  }
  return { ok: true, loans: portable }
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function base64UrlDecode(encoded: string): Uint8Array | null {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) {
    return null
  }
  const padded = encoded.replaceAll('-', '+').replaceAll('_', '/')
    + '='.repeat((4 - (encoded.length % 4)) % 4)
  try {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index)
    }
    return bytes
  } catch {
    return null
  }
}

function concatBytes(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  const result = new Uint8Array(totalLength)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

async function compressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null
  try {
    const stream = new CompressionStream('deflate-raw')
    const writer = stream.writable.getWriter()
    const reader = stream.readable.getReader()
    const input = new Uint8Array(bytes.byteLength)
    input.set(bytes)

    const writePromise = writer.write(input).then(() => writer.close())
    const chunks: Uint8Array[] = []
    let total = 0

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      total += value.byteLength
    }
    await writePromise
    return concatBytes(chunks, total)
  } catch {
    return null
  }
}

async function decompressDeflateRaw(
  bytes: Uint8Array,
  maxBytes = MAX_DECOMPRESSED_BYTES,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; code: 'unsupported-compression' | 'too-large' | 'invalid-format' }> {
  if (typeof DecompressionStream !== 'function') {
    return { ok: false, code: 'unsupported-compression' }
  }
  let stream: DecompressionStream
  try {
    stream = new DecompressionStream('deflate-raw')
  } catch {
    return { ok: false, code: 'unsupported-compression' }
  }

  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()
  const input = new Uint8Array(bytes.byteLength)
  input.set(bytes)

  let exceededLimit = false
  const writePromise = writer
    .write(input)
    .then(() => writer.close())
    .catch((error: unknown) => ({ error }))

  const chunks: Uint8Array[] = []
  let total = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        exceededLimit = true
        await reader.cancel().catch(() => {})
        await writer.abort().catch(() => {})
        return { ok: false, code: 'too-large' }
      }
      chunks.push(value)
    }
  } catch {
    await writer.abort().catch(() => {})
    return exceededLimit ? { ok: false, code: 'too-large' } : { ok: false, code: 'invalid-format' }
  }

  const writeResult = await writePromise
  if (writeResult && typeof writeResult === 'object' && 'error' in writeResult) {
    return { ok: false, code: 'invalid-format' }
  }

  return { ok: true, bytes: concatBytes(chunks, total) }
}

function encodeCompactLoans(loans: readonly PortableLoan[]): string {
  const tuples: CompactLoanTuple[] = loans.map((loan) => [
    loan.name,
    loan.type === 'subsidized' ? 0 : 1,
    loan.principalCents,
    loan.accruedInterestCents,
    loan.annualRatePercent,
    loan.monthlyPaymentCents,
    loan.balanceDate,
    loan.nextPaymentDate,
    loan.dueDay,
  ])
  return JSON.stringify(tuples)
}

function decodeCompactLoans(jsonText: string): TransferParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return { ok: false, code: 'invalid-format', message: 'This share link appears corrupted or incomplete.' }
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, code: 'invalid-format', message: 'This share link appears corrupted or incomplete.' }
  }
  if (parsed.length === 0) {
    return { ok: false, code: 'empty', message: 'This share link doesn’t contain any loans.' }
  }
  if (parsed.length > MAX_TRANSFER_LOANS) {
    return {
      ok: false,
      code: 'too-many-loans',
      message: `This link contains more than ${MAX_TRANSFER_LOANS} loans and can’t be imported.`,
    }
  }
  const loans: PortableLoan[] = []
  for (const item of parsed) {
    if (!Array.isArray(item) || item.length !== 9) {
      return { ok: false, code: 'invalid-format', message: 'This share link appears corrupted or incomplete.' }
    }
    const [
      name,
      typeCode,
      principalCents,
      accruedInterestCents,
      annualRatePercent,
      monthlyPaymentCents,
      balanceDate,
      nextPaymentDate,
      dueDay,
    ] = item as unknown[]
    if (typeCode !== 0 && typeCode !== 1) {
      return { ok: false, code: 'invalid-loan', message: 'Some loan details in this share link aren’t valid.' }
    }
    try {
      loans.push(readLoanFields({
        name,
        type: typeCode === 0 ? 'subsidized' : 'unsubsidized',
        principalCents,
        accruedInterestCents,
        annualRatePercent,
        monthlyPaymentCents,
        balanceDate,
        nextPaymentDate,
        dueDay,
      }, true))
    } catch {
      return { ok: false, code: 'invalid-loan', message: 'Some loan details in this share link aren’t valid.' }
    }
  }
  return { ok: true, loans }
}

export async function encodeSharePayload(
  loans: readonly Loan[],
  options: { compress?: boolean } = {},
): Promise<SharePayloadResult> {
  const validated = toPortableLoans(loans)
  if (!validated.ok) return validated

  const utf8Bytes = new TextEncoder().encode(encodeCompactLoans(validated.loans))
  const compressed = options.compress === false ? null : await compressDeflateRaw(utf8Bytes)
  if (compressed && compressed.byteLength < utf8Bytes.byteLength) {
    return {
      ok: true,
      payload: `v${BACKUP_SCHEMA_VERSION}z.${base64UrlEncode(compressed)}`,
      compressed: true,
    }
  }
  return {
    ok: true,
    payload: `v${BACKUP_SCHEMA_VERSION}.${base64UrlEncode(utf8Bytes)}`,
    compressed: false,
  }
}

export async function buildShareUrl(
  loans: readonly Loan[],
  baseUrl: string,
  options: { compress?: boolean; maxUrlLength?: number } = {},
): Promise<ShareUrlResult> {
  const encoded = await encodeSharePayload(loans, { compress: options.compress })
  if (!encoded.ok) return encoded

  const url = new URL(baseUrl)
  url.hash = ''
  const fullUrl = `${url.toString()}${SHARE_HASH_PREFIX}${encoded.payload}`
  const limit = options.maxUrlLength ?? MAX_SHARE_URL_LENGTH
  if (fullUrl.length > limit) {
    return {
      ok: false,
      code: 'too-large',
      message: 'This loan list is too large for a share link. Export a JSON backup file instead.',
    }
  }
  return {
    ok: true,
    url: fullUrl,
    payload: encoded.payload,
    compressed: encoded.compressed,
  }
}

export function extractSharePayloadFromHash(hash: string): string | null {
  if (!hash.startsWith(SHARE_HASH_PREFIX)) return null
  const raw = hash.slice(SHARE_HASH_PREFIX.length).trim()
  if (!raw.includes('%')) return raw
  try {
    return decodeURIComponent(raw).trim()
  } catch {
    return raw
  }
}

export async function decodeSharePayload(payload: string): Promise<TransferParseResult> {
  const trimmed = payload.trim()
  if (!trimmed) {
    return { ok: false, code: 'invalid-format', message: 'This share link appears incomplete.' }
  }
  if (trimmed.length > MAX_SHARE_PAYLOAD_CHARS) {
    return { ok: false, code: 'too-large', message: 'This share link is too large to open. Ask for a JSON backup file instead.' }
  }

  const match = /^v(\d+)(z?)\.(.+)$/.exec(trimmed)
  if (!match) {
    return { ok: false, code: 'invalid-format', message: 'This share link appears corrupted or incomplete.' }
  }
  const [, versionStr, zipFlag, encoded] = match
  if (versionStr !== String(BACKUP_SCHEMA_VERSION)) {
    return {
      ok: false,
      code: 'unsupported-version',
      message: 'This share link was created with an unsupported version of Loan Killer. Ask for a JSON backup file instead.',
    }
  }

  const rawBytes = base64UrlDecode(encoded ?? '')
  if (!rawBytes) {
    return { ok: false, code: 'invalid-format', message: 'This share link appears corrupted or incomplete.' }
  }

  let utf8Bytes: Uint8Array
  if (zipFlag === 'z') {
    const decompressed = await decompressDeflateRaw(rawBytes)
    if (!decompressed.ok) {
      if (decompressed.code === 'unsupported-compression') {
        return {
          ok: false,
          code: 'unsupported-compression',
          message: 'This browser can’t open compressed share links. Ask for a JSON backup file instead.',
        }
      }
      if (decompressed.code === 'too-large') {
        return {
          ok: false,
          code: 'too-large',
          message: 'This share link is too large to open safely.',
        }
      }
      return {
        ok: false,
        code: 'invalid-format',
        message: 'This share link appears corrupted or incomplete.',
      }
    }
    utf8Bytes = decompressed.bytes
  } else {
    utf8Bytes = rawBytes
  }

  let jsonText: string
  try {
    jsonText = new TextDecoder('utf-8', { fatal: true }).decode(utf8Bytes)
  } catch {
    return { ok: false, code: 'invalid-format', message: 'This share link appears corrupted or incomplete.' }
  }

  return decodeCompactLoans(jsonText)
}

export function backupFilename(date = today()): string {
  return `loan-killer-loans-${date}.json`
}

export function exportLoansToJson(
  loans: readonly Loan[],
  exportedAt = new Date().toISOString(),
): string {
  const validated = toPortableLoans(loans)
  if (!validated.ok) throw new Error(validated.message)
  const doc: LoanBackupDocument = {
    app: BACKUP_APP_ID,
    version: BACKUP_SCHEMA_VERSION,
    exportedAt,
    loans: validated.loans,
  }
  return JSON.stringify(doc, null, 2)
}

export function parseLoanBackupJson(raw: string): TransferParseResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, code: 'empty', message: 'This backup file is empty.' }
  }
  if (new TextEncoder().encode(trimmed).byteLength > MAX_BACKUP_BYTES) {
    return { ok: false, code: 'too-large', message: 'This backup file is too large to import.' }
  }
  let data: unknown
  try {
    data = JSON.parse(trimmed)
  } catch {
    return { ok: false, code: 'invalid-format', message: 'Couldn’t read that JSON backup. Make sure you selected a Loan Killer backup file.' }
  }
  if (!isObject(data)) {
    return { ok: false, code: 'invalid-format', message: 'This file isn’t a valid Loan Killer backup.' }
  }
  if (data.app !== undefined && data.app !== BACKUP_APP_ID) {
    return { ok: false, code: 'invalid-format', message: 'This file isn’t a Loan Killer backup.' }
  }
  if (data.version !== LEGACY_BACKUP_SCHEMA_VERSION && data.version !== BACKUP_SCHEMA_VERSION) {
    if (typeof data.version === 'number' && data.version > BACKUP_SCHEMA_VERSION) {
      return {
        ok: false,
        code: 'unsupported-version',
        message: 'This backup was created by a newer version of Loan Killer and can’t be imported here.',
      }
    }
    return { ok: false, code: 'invalid-format', message: 'This file isn’t a supported Loan Killer backup.' }
  }
  if (!Array.isArray(data.loans)) {
    return { ok: false, code: 'invalid-format', message: 'This backup is missing its loan list.' }
  }
  if (data.loans.length === 0) {
    return { ok: false, code: 'empty', message: 'No loans were found in this backup.' }
  }
  if (data.loans.length > MAX_TRANSFER_LOANS) {
    return {
      ok: false,
      code: 'too-many-loans',
      message: `This backup contains more than ${MAX_TRANSFER_LOANS} loans and can’t be imported at once.`,
    }
  }

  const requireDueDay = data.version === BACKUP_SCHEMA_VERSION
  const loans: PortableLoan[] = []
  for (const item of data.loans) {
    try {
      loans.push(readLoanFields(item, requireDueDay))
    } catch {
      return { ok: false, code: 'invalid-loan', message: 'One or more loans in this backup have invalid details.' }
    }
  }
  return { ok: true, loans }
}

export async function parseImportInput(
  raw: string,
): Promise<{ source: 'link' | 'paste'; result: TransferParseResult }> {
  const trimmed = raw.trim()
  if (!trimmed) {
    return {
      source: 'paste',
      result: { ok: false, code: 'empty', message: 'Paste a share link or JSON backup first.' },
    }
  }
  if (trimmed.startsWith('{')) {
    return { source: 'paste', result: parseLoanBackupJson(trimmed) }
  }
  if (trimmed.startsWith(SHARE_HASH_PREFIX)) {
    const payload = extractSharePayloadFromHash(trimmed) ?? ''
    return { source: 'link', result: await decodeSharePayload(payload) }
  }
  if (/^v\d+z?\./.test(trimmed)) {
    return { source: 'link', result: await decodeSharePayload(trimmed) }
  }
  try {
    const parsedUrl = new URL(trimmed)
    const payload = extractSharePayloadFromHash(parsedUrl.hash)
    if (payload !== null) {
      return { source: 'link', result: await decodeSharePayload(payload) }
    }
  } catch {
    // Not a URL; fall through to JSON parsing.
  }
  return { source: 'paste', result: parseLoanBackupJson(trimmed) }
}

export function materializeImportedLoans(loans: readonly PortableLoan[]): LoanRecord[] {
  return loans.map((loan) => ({
    ...loan,
    id: crypto.randomUUID(),
    fromExample: false,
  }))
}
