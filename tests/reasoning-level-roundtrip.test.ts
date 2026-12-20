import { describe, expect, it } from 'vitest'
import { createDoubaoAdapter, DOUBAO_PROVIDER } from '../src/index.ts'
import { requestOptions } from '../src/doubao-shim.ts'
import { needDeepThinkValue } from '../src/doubao-catalog.ts'
import { buildChatBody } from '../src/doubao-upstream.ts'

/**
 * The adapter's thinkingLevelMap is fed directly to the shim as
 * `reasoning_effort`, so testing the two spellings separately misses a dropped
 * choice. These cases cross the real adapter-to-body seam.
 */
const shim = {
  baseUrlSync: () => 'http://127.0.0.1:9',
  baseUrl: async () => 'http://127.0.0.1:9',
  token: () => 'test',
} as never

function makeAdapter(options: Array<{ level: number; name: string }>, id = 'probe') {
  const { adapter } = createDoubaoAdapter({
    shim,
    modelsProvider: () => [{
      id,
      name: id,
      reasoning: true,
      reasoningOptions: options,
    }],
  })
  const map = adapter.modelOf(adapter.current(), DOUBAO_PROVIDER, id).thinkingLevelMap ?? {}
  return { adapter, map }
}

describe('reasoning level round-trip', () => {
  it('sends the middle rung (4) when DSH selects medium', () => {
    const { map } = makeAdapter([
      { level: 3, name: '低' },
      { level: 4, name: '中' },
      { level: 5, name: '高' },
    ])
    expect(map.medium).toBe('mid')
    const opts = requestOptions({ model: 'probe', reasoning_effort: map.medium as string })
    expect(opts.reasoningLevel).toBe('mid')
    const body = buildChatBody('hello', { modelKey: 'probe', reasoningLevel: opts.reasoningLevel })
    expect(body.option.model_config.reasoning_effort).toBe(4)
    expect(body.option.conversation_init_ext.reasoning_effort).toBe('4')
  })

  it('keeps every rung reachable for a five-rung model', () => {
    const { map } = makeAdapter([
      { level: 3, name: '低' },
      { level: 4, name: '中' },
      { level: 5, name: '高' },
      { level: 6, name: '极高' },
      { level: 7, name: '最高' },
    ])
    expect(map).toMatchObject({ low: 'low', medium: 'mid', high: 'high', xhigh: 'xhigh', max: 'max' })
    for (const [level, expected] of [['low', 3], ['medium', 4], ['high', 5], ['xhigh', 6], ['max', 7]] as const) {
      const opts = requestOptions({ model: 'probe', reasoning_effort: map[level] as string })
      const body = buildChatBody('hello', { modelKey: 'probe', reasoningLevel: opts.reasoningLevel })
      expect(body.option.model_config.reasoning_effort).toBe(expected)
    }
  })

  it('passes an unrecognised menu ordinal through as a number (自动 has 8)', () => {
    const { map } = makeAdapter([
      { level: 3, name: '低' },
      { level: 8, name: '中' },
      { level: 5, name: '高' },
    ], 'auto')
    expect(map.medium).toBe('8')
    const opts = requestOptions({ model: 'auto', reasoning_effort: map.medium as string })
    expect(opts.reasoningLevel).toBe('8')
    const body = buildChatBody('hello', { modelKey: 'auto', reasoningLevel: opts.reasoningLevel })
    expect(body.option.model_config.reasoning_effort).toBe(8)
  })

  it('maps Off to the deep-think-off path instead of the weakest thinking rung', () => {
    const { map } = makeAdapter([
      { level: 3, name: '低' },
      { level: 4, name: '中' },
      { level: 5, name: '高' },
    ])
    expect(map.off).toBe('off')
    const opts = requestOptions({ model: 'probe', reasoning_effort: map.off as string })
    expect(opts.deepThink).toBe(false)
    const body = buildChatBody('hello', { modelKey: 'probe', deepThink: opts.deepThink })
    expect(body.option.need_deep_think).toBe(needDeepThinkValue(false))
    expect(body.ext.use_deep_think).toBe(String(needDeepThinkValue(false)))
  })
})
