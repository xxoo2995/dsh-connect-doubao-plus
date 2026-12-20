/**
 * The DSH Session's current working directory is per-session; the plugin host
 * is one process serving many Sessions. The provider adapter receives a
 * sessionId in the request-header context, so it can resolve that Session's
 * directory and pass it to the loopback shim as a private routing header.
 *
 * Base64url keeps arbitrary POSIX/Windows paths valid as an HTTP header value.
 * The shim never forwards this header to Doubao; it only uses the decoded path
 * for `general_task_param.workspace` and task bookkeeping paths.
 */

export const DOUBAO_WORKSPACE_HEADER = 'x-dsh-doubao-workspace'

const MAX_WORKSPACE_CHARS = 8_192

export function encodeWorkspaceHeader(cwd: string | undefined): string | undefined {
  if (typeof cwd !== 'string' || cwd === '' || cwd.length > MAX_WORKSPACE_CHARS) return undefined
  if (cwd.includes('\u0000') || cwd.includes('\n') || cwd.includes('\r')) return undefined
  return Buffer.from(cwd, 'utf8').toString('base64url')
}

export function decodeWorkspaceHeader(value: string | string[] | undefined): string | undefined {
  if (typeof value !== 'string' || value === '' || !/^[A-Za-z0-9_-]+$/.test(value)) return undefined
  let cwd: string
  try {
    const bytes = Buffer.from(value, 'base64url')
    if (bytes.toString('base64url') !== value) return undefined
    cwd = bytes.toString('utf8')
  } catch {
    return undefined
  }
  if (cwd === '' || cwd.length > MAX_WORKSPACE_CHARS) return undefined
  if (cwd.includes('\u0000') || cwd.includes('\n') || cwd.includes('\r')) return undefined
  return cwd
}
