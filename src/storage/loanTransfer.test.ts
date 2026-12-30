import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoanRecord } from '../domain/portfolio'
import {
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  backupFilename,
  buildShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  exportLoansToJson,
  extractSharePayloadFromHash,
  materializeImportedLoans,
  MAX_SHARE_URL_LENGTH,
  MAX_TRANSFER_LOANS,
  parseImportInput,
  parseLoanBackupJson,
  SHARE_HASH_PREFIX,
} from './loanTransfer'

const sampleLoan: LoanRecord = {
  id: 'local-id-1',
  fromExample: true,
  name: 'Direct Loan A',
  type: 'unsubsidized',
  principalCents: 1_800_001,
  accruedInterestCents: 7_501,
  annualRatePercent: 5.1234,
  monthlyPaymentCents: 20_001,
  balanceDate: '2025-01-01',
  nextPaymentDate: '2025-02-01',
  dueDay: 1,
}

const monthEndLoan: LoanRecord = {
  id: 'local-id-2',
  fromExample: false,
  name: 'Grad PLUS · #2 (日本語)',
  type: 'subsidized',
  principalCents: 650_000,
  accruedInterestCents: 0,
  annualRatePercent: 6.8,
  monthlyPaymentCents: 0,
  balanceDate: '2025-02-15',
  nextPaymentDate: '2025-02-28',
  dueDay: 31,
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('share link encoding and decoding', () => {
  it('encodes loans into the URL hash fragment (never query params), preserves all v2 fields, and strips id/fromExample', async () => {
    const built = await buildShareUrl([sampleLoan, monthEndLoan], 'https://loankiller.app/app/?ref=home#old')
    expect(built.ok).toBe(true)
    if (!built.ok) throw new Error('Expected share url')

    const parsedUrl = new URL(built.url)
    expect(parsedUrl.search).toBe('?ref=home')
    expect(parsedUrl.hash.startsWith(SHARE_HASH_PREFIX)).toBe(true)
    expect(built.url).not.toContain('local-id-1')
    expect(built.url).not.toContain('fromExample')

    const payload = extractSharePayloadFromHash(parsedUrl.hash)
    expect(payload).toBe(built.payload)
    const decoded = await decodeSharePayload(payload!)
    expect(decoded).toEqual({
      ok: true,
      loans: [
        {
          name: sampleLoan.name,
          type: sampleLoan.type,
          principalCents: sampleLoan.principalCents,
          accruedInterestCents: sampleLoan.accruedInterestCents,
          annualRatePercent: sampleLoan.annualRatePercent,
          monthlyPaymentCents: sampleLoan.monthlyPaymentCents,
          balanceDate: sampleLoan.balanceDate,
          nextPaymentDate: sampleLoan.nextPaymentDate,
          dueDay: 1,
        },
        {
          name: monthEndLoan.name,
          type: monthEndLoan.type,
          principalCents: monthEndLoan.principalCents,
          accruedInterestCents: monthEndLoan.accruedInterestCents,
          annualRatePercent: monthEndLoan.annualRatePercent,
          monthlyPaymentCents: monthEndLoan.monthlyPaymentCents,
          balanceDate: monthEndLoan.balanceDate,
          nextPaymentDate: monthEndLoan.nextPaymentDate,
          dueDay: 31,
        },
      ],
    })
  })

  it('compresses realistic 20-loan portfolios compactly well under the share URL limit', async () => {
    const twentyLoans = Array.from({ length: 20 }, (_, index) => ({
      ...sampleLoan,
      id: `loan-${index + 1}`,
      name: `Direct Loan ${String(index + 1).padStart(2, '0')}`,
      principalCents: 350_000 + index * 25_000,
      annualRatePercent: Number((4.5 + index * 0.15).toFixed(2)),
    }))
    const built = await buildShareUrl(twentyLoans, 'https://loankiller.app/')
    expect(built.ok).toBe(true)
    if (!built.ok) throw new Error('Expected share url')
    expect(built.compressed).toBe(true)
    expect(built.payload.startsWith('v2z.')).toBe(true)
    expect(built.url.length).toBeLessThan(MAX_SHARE_URL_LENGTH)

    const decoded = await decodeSharePayload(built.payload)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) throw new Error('Expected decoded loans')
    expect(decoded.loans).toHaveLength(20)
    expect(decoded.loans[19]?.name).toBe('Direct Loan 20')
  })

  it('falls back cleanly to uncompressed v2. payload when CompressionStream is unavailable', async () => {
    vi.stubGlobal('CompressionStream', undefined)
    const encoded = await encodeSharePayload([sampleLoan, monthEndLoan])
    expect(encoded.ok).toBe(true)
    if (!encoded.ok) throw new Error('Expected encoded payload')
    expect(encoded.compressed).toBe(false)
    expect(encoded.payload.startsWith('v2.')).toBe(true)

    const decoded = await decodeSharePayload(encoded.payload)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) throw new Error('Expected decoded loans')
    expect(decoded.loans).toHaveLength(2)
    expect(decoded.loans[1]?.name).toBe('Grad PLUS · #2 (日本語)')
  })

  it('returns a clear error when a compressed link is opened without DecompressionStream', async () => {
    const manyLoans = Array.from({ length: 8 }, (_, index) => ({
      ...sampleLoan,
      id: `l-${index}`,
      name: `Federal Direct Unsubsidized Loan ${index + 1}`,
    }))
    const encoded = await encodeSharePayload(manyLoans)
    expect(encoded.ok && encoded.compressed).toBe(true)
    if (!encoded.ok) throw new Error('Expected compressed payload')

    vi.stubGlobal('DecompressionStream', undefined)
    const decoded = await decodeSharePayload(encoded.payload)
    expect(decoded.ok).toBe(false)
    if (decoded.ok) throw new Error('Expected failure')
    expect(decoded.code).toBe('unsupported-compression')
  })

  it('guards against oversized share URLs with a friendly message pointing to JSON export', async () => {
    const built = await buildShareUrl([sampleLoan, monthEndLoan], 'https://loankiller.app/', {
      maxUrlLength: 80,
    })
    expect(built.ok).toBe(false)
    if (built.ok) throw new Error('Expected too-large error')
    expect(built.code).toBe('too-large')
    expect(built.message).toContain('JSON backup')
  })

  it('rejects empty, truncated, corrupted, unsupported-version, and invalid-loan share payloads', async () => {
    expect((await decodeSharePayload('')).ok).toBe(false)
    expect((await decodeSharePayload('not-a-payload')).ok).toBe(false)
    expect((await decodeSharePayload('v2.!!!invalid-base64!!!')).ok).toBe(false)
    expect((await decodeSharePayload('v2z.AAAA')).ok).toBe(false)

    const future = await decodeSharePayload('v3.W10')
    expect(future.ok).toBe(false)
    if (!future.ok) expect(future.code).toBe('unsupported-version')

    // Truncate a valid compressed payload
    const manyLoans = Array.from({ length: 6 }, (_, i) => ({ ...sampleLoan, id: `id-${i}`, name: `Loan ${i}` }))
    const encoded = await encodeSharePayload(manyLoans)
    if (!encoded.ok) throw new Error('Expected encoded')
    const truncated = await decodeSharePayload(encoded.payload.slice(0, -10))
    expect(truncated.ok).toBe(false)

    // Valid envelope containing an invalid loan (negative cents)
    const badJson = JSON.stringify([['Bad', 1, -100, 0, 5, 100, '2025-01-01', '2025-02-01', 1]])
    const badB64 = Buffer.from(badJson, 'utf8').toString('base64url')
    const badResult = await decodeSharePayload(`v2.${badB64}`)
    expect(badResult.ok).toBe(false)
    if (!badResult.ok) expect(badResult.code).toBe('invalid-loan')

    // Valid envelope containing empty loan array
    const emptyB64 = Buffer.from('[]', 'utf8').toString('base64url')
    const emptyResult = await decodeSharePayload(`v2.${emptyB64}`)
    expect(emptyResult.ok).toBe(false)
    if (!emptyResult.ok) expect(emptyResult.code).toBe('empty')
  })

  it('aborts decompression when a compressed share payload expands past the safety limit', async () => {
    const hugeBytes = new Uint8Array(140_000).fill(65)
    const stream = new CompressionStream('deflate-raw')
    const writer = stream.writable.getWriter()
    const reader = stream.readable.getReader()
    const writePromise = writer.write(hugeBytes).then(() => writer.close())
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      total += value.byteLength
    }
    await writePromise
    const compressed = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      compressed.set(chunk, offset)
      offset += chunk.byteLength
    }
    const b64 = Buffer.from(compressed).toString('base64url')
    const decoded = await decodeSharePayload(`v2z.${b64}`)
    expect(decoded.ok).toBe(false)
    if (!decoded.ok) expect(decoded.code).toBe('too-large')
  })

  it('extracts hash payloads only for #import= and preserves empty #import= for error display', () => {
    expect(extractSharePayloadFromHash('')).toBeNull()
    expect(extractSharePayloadFromHash('#main')).toBeNull()
    expect(extractSharePayloadFromHash('#import=')).toBe('')
    expect(extractSharePayloadFromHash('#import=v2.abc')).toBe('v2.abc')
    expect(extractSharePayloadFromHash('#import=v2.abc%20')).toBe('v2.abc')
  })
})

describe('JSON backup export and import', () => {
  it('exports versioned v2 JSON without ephemeral fields and round-trips cleanly', () => {
    expect(backupFilename('2025-01-15')).toBe('loan-killer-loans-2025-01-15.json')
    const json = exportLoansToJson([sampleLoan, monthEndLoan], '2025-01-15T12:00:00.000Z')
    const parsed = JSON.parse(json) as Record<string, unknown>
    expect(parsed.app).toBe(BACKUP_APP_ID)
    expect(parsed.version).toBe(BACKUP_SCHEMA_VERSION)
    expect(parsed.exportedAt).toBe('2025-01-15T12:00:00.000Z')
    expect(json).not.toContain('local-id-1')
    expect(json).not.toContain('fromExample')

    const imported = parseLoanBackupJson(json)
    expect(imported.ok).toBe(true)
    if (!imported.ok) throw new Error('Expected valid import')
    expect(imported.loans).toHaveLength(2)
    expect(imported.loans[1]?.dueDay).toBe(31)
  })

  it('supports v1 loan records by inferring dueDay while enforcing strict dueDay on v2', () => {
    const { dueDay: _omitted, ...legacyLoan } = sampleLoan
    void _omitted
    const v1Json = JSON.stringify({
      version: 1,
      loans: [{ ...legacyLoan, balanceDate: '2024-01-29', nextPaymentDate: '2024-02-29' }],
    })
    const v1Imported = parseLoanBackupJson(v1Json)
    expect(v1Imported.ok).toBe(true)
    if (!v1Imported.ok) throw new Error('Expected v1 import')
    expect(v1Imported.loans[0]?.dueDay).toBe(29)

    const v2MissingDueDay = JSON.stringify({
      app: BACKUP_APP_ID,
      version: 2,
      loans: [legacyLoan],
    })
    const v2Rejected = parseLoanBackupJson(v2MissingDueDay)
    expect(v2Rejected.ok).toBe(false)
    if (!v2Rejected.ok) expect(v2Rejected.code).toBe('invalid-loan')
  })

  it('rejects wrong app, unsupported versions, empty lists, excessive loan counts, and invalid fields', () => {
    expect(parseLoanBackupJson('')).toMatchObject({ ok: false, code: 'empty' })
    expect(parseLoanBackupJson('{ bad json')).toMatchObject({ ok: false, code: 'invalid-format' })
    expect(parseLoanBackupJson(JSON.stringify({ app: 'other-app', version: 2, loans: [sampleLoan] })))
      .toMatchObject({ ok: false, code: 'invalid-format' })
    expect(parseLoanBackupJson(JSON.stringify({ app: BACKUP_APP_ID, version: 99, loans: [sampleLoan] })))
      .toMatchObject({ ok: false, code: 'unsupported-version' })
    expect(parseLoanBackupJson(JSON.stringify({ app: BACKUP_APP_ID, version: 2, loans: [] })))
      .toMatchObject({ ok: false, code: 'empty' })

    const tooMany = Array.from({ length: MAX_TRANSFER_LOANS + 1 }, (_, i) => ({ ...sampleLoan, name: `Loan ${i}` }))
    expect(parseLoanBackupJson(JSON.stringify({ app: BACKUP_APP_ID, version: 2, loans: tooMany })))
      .toMatchObject({ ok: false, code: 'too-many-loans' })

    // All-or-nothing: one bad loan rejects the whole backup
    expect(parseLoanBackupJson(JSON.stringify({
      app: BACKUP_APP_ID,
      version: 2,
      loans: [sampleLoan, { ...sampleLoan, annualRatePercent: 101 }],
    }))).toMatchObject({ ok: false, code: 'invalid-loan' })
  })

  it('parses pasted JSON backups, full share URLs, hash fragments, and bare share payloads', async () => {
    const built = await buildShareUrl([sampleLoan], 'https://loankiller.app/')
    if (!built.ok) throw new Error('Expected share url')

    const fromUrl = await parseImportInput(built.url)
    expect(fromUrl.source).toBe('link')
    expect(fromUrl.result.ok).toBe(true)

    const fromHash = await parseImportInput(`${SHARE_HASH_PREFIX}${built.payload}`)
    expect(fromHash.source).toBe('link')
    expect(fromHash.result.ok).toBe(true)

    const fromBare = await parseImportInput(built.payload)
    expect(fromBare.source).toBe('link')
    expect(fromBare.result.ok).toBe(true)

    // JSON backup whose loan name literally includes "#import=" must still parse as JSON
    const trickyJson = exportLoansToJson([{ ...sampleLoan, name: 'Loan #import=test' }])
    const fromJson = await parseImportInput(trickyJson)
    expect(fromJson.source).toBe('paste')
    expect(fromJson.result.ok).toBe(true)
    if (fromJson.result.ok) expect(fromJson.result.loans[0]?.name).toBe('Loan #import=test')
  })

  it('materializes imported loans with fresh unique IDs and fromExample: false', () => {
    const imported = parseLoanBackupJson(exportLoansToJson([sampleLoan, sampleLoan]))
    if (!imported.ok) throw new Error('Expected valid import')
    const materialized = materializeImportedLoans(imported.loans)
    expect(materialized).toHaveLength(2)
    expect(materialized[0]?.id).not.toBe(sampleLoan.id)
    expect(materialized[0]?.id).not.toBe(materialized[1]?.id)
    expect(materialized.every((item) => item.fromExample === false)).toBe(true)
  })
})
