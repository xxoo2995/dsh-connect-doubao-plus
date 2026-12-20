import { afterEach, describe, expect, it, vi } from 'vitest'
import { REQUIRED_COOKIE_NAMES, type DoubaoCredentials } from '../src/doubao-auth.ts'
import { createDoubaoAdapter, DOUBAO_PROVIDER } from '../src/index.ts'
import { createDoubaoShim, type DoubaoShim } from '../src/doubao-shim.ts'
import {
  DOUBAO_WORKSPACE_HEADER,
  decodeWorkspaceHeader,
  encodeWorkspaceHeader,
} from '../src/doubao-workspace.ts'

const realFetch = globalThis.fetch
let shim: DoubaoShim | undefined

const credentials: DoubaoCredentials = {
  ok: true,
  header: 'sessionid=test',
  pairs: new Map(REQUIRED_COOKIE_NAMES.map(name => [name, 'test-value'])),
}

afterEach(async () => {
  vi.unstubAllGlobals()
  if (shim !== undefined) await shim.close()
  shim = undefined
})

function frame(event: string, data: unknown): string {
  return `id: 1\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

function sseResponse(parts: readonly string[]): Response {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(parts.join('')))
      controller.close()
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('session workspace routing', () => {
  it('round-trips Unicode and spaces through the private header encoding', () => {
    const cwd = '/Users/test/项目 A with spaces'
    expect(decodeWorkspaceHeader(encodeWorkspaceHeader(cwd))).toBe(cwd)
    expect(decodeWorkspaceHeader('not base64url!')).toBeUndefined()
    expect(encodeWorkspaceHeader('bad\npath')).toBeUndefined()
  })

  it('puts the session cwd on the shim request header', () => {
    const seen: Array<string | undefined> = []
    const { adapter } = createDoubaoAdapter({
      shim: {
        baseUrlSync: () => 'http://127.0.0.1:9',
        baseUrl: async () => 'http://127.0.0.1:9',
        token: () => 'test',
      } as never,
      resolveWorkspace: (sessionId) => {
        seen.push(sessionId)
        return '/Users/test/project A'
      },
    })
    const config = (adapter as unknown as {
      config: {
        prepareHeaders?: (
          request: { provider: string; model: string; baseURL: string; sessionId?: string },
          headers: Headers,
        ) => Headers
      }
    }).config
    const headers = config.prepareHeaders?.({
      provider: DOUBAO_PROVIDER,
      model: 'probe',
      baseURL: 'http://127.0.0.1:9',
      sessionId: 'session-123',
    }, new Headers())
    expect(seen).toEqual(['session-123'])
    expect(decodeWorkspaceHeader(headers?.get(DOUBAO_WORKSPACE_HEADER))).toBe('/Users/test/project A')
  })

  it('uses the header workspace in task-mode params instead of process.cwd()', async () => {
    const cwd = '/tmp/DSH 工作区/project A'
    const bodies: Array<Record<string, any>> = []
    let toolAckCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.startsWith('http://127.0.0.1:')) return realFetch(input as RequestInfo | URL, init)
      if (url.includes('/quota/summary/')) {
        return new Response(JSON.stringify({ code: 0, data: { window_limit_section: { usage_exhausted: false } } }), {
          status: 200, headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/tool_local/')) {
        toolAckCalls += 1
        // A single transient ACK failure must not stop the responder.
        if (url.includes('/tool_local/msg/ack') && toolAckCalls === 1) {
          return new Response('temporarily unavailable', { status: 503 })
        }
        return new Response(JSON.stringify({ code: 0, data: {} }), {
          status: 200, headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/chat/completion')) {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, any>)
        return sseResponse([
          frame('STREAM_CHUNK', {
            block_type: 10000,
            block_id: 'answer',
            content: { text_block: { text: 'ok' } },
          }),
          frame('SSE_REPLY_END', {}),
        ])
      }
      throw new Error(`unexpected fetch: ${url}`)
    }))

    shim = createDoubaoShim({ resolveCredentials: () => credentials, toolEmulation: () => true })
    const response = await realFetch(`${await shim.baseUrl()}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${shim.token()}`,
        'content-type': 'application/json',
        [DOUBAO_WORKSPACE_HEADER]: encodeWorkspaceHeader(cwd)!,
      },
      body: JSON.stringify({
        model: '5',
        stream: false,
        messages: [{ role: 'user', content: 'inspect the workspace' }],
      }),
    })
    expect(response.status).toBe(200)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]?.option?.general_task_param?.client_option?.workspace).toBe(cwd)
    expect(toolAckCalls).toBeGreaterThanOrEqual(2)
  })
})
