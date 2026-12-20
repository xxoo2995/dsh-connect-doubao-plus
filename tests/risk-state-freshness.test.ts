import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DoubaoCredentials } from '../src/doubao-auth.ts'
import { clearRiskCircuit, riskCircuitRemainingMs } from '../src/doubao-upstream.ts'

const credentials: DoubaoCredentials = {
  ok: true,
  header: 'sessionid=current-account',
  pairs: new Map([['sessionid', 'current-account']]),
}

afterEach(() => {
  delete process.env.DSH_DOUBAO_RISK_STATE_PATH
})

describe('risk state read-modify-write', () => {
  it('reads through the lock instead of accepting a five-second-old mirror', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dsh-risk-freshness-'))
    const path = join(directory, 'circuit.json')
    process.env.DSH_DOUBAO_RISK_STATE_PATH = path
    try {
      writeFileSync(path, JSON.stringify({ accounts: {} }), 'utf8')
      // Populate the fast-path mirror while the circuit is closed.
      expect(riskCircuitRemainingMs()).toBe(0)

      // Simulate another host opening a cooldown after the mirror was read.
      const otherUntil = Date.now() + 60_000
      writeFileSync(path, JSON.stringify({ accounts: { other: { until: otherUntil, strikes: 1 } } }), 'utf8')

      // This account has nothing to clear, so a correct fresh read must leave
      // the other account's cooldown alone instead of writing the stale state.
      clearRiskCircuit(credentials)
      const after = JSON.parse(readFileSync(path, 'utf8')) as {
        accounts?: Record<string, { until?: number }>
      }
      expect(after.accounts?.other?.until).toBe(otherUntil)
    } finally {
      delete process.env.DSH_DOUBAO_RISK_STATE_PATH
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
