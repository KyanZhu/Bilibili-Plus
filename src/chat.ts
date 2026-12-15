import type { Provider } from './types'

type Chat = {
  target: Provider
  key: string
  system?: string
  input: string
  signal: AbortSignal
  request?: typeof fetch
  progress?: (chars: number, reasoning: boolean) => void
}

class ChatError extends Error {}

// Only return our own diagnostics. Some upstream services echo prompts or credentials in errors.
function serviceError(status: number, detail: string): never {
  const code = status >= 400 ? '（HTTP ' + status + '）' : ''
  if (status === 401 || status === 403 || /invalid_api_key|authentication_error/i.test(detail))
    throw new ChatError('AI 服务鉴权失败，请检查 API 密钥和模型权限' + code)
  if (
    status === 413 ||
    /context[_ -]?(length|window)|too many (input )?tokens|maximum.*tokens|tokens.*exceed|input.{0,30}too long|上下文.{0,10}(长|限)/i.test(
      detail,
    )
  )
    throw new ChatError('内容超出模型容量，请减少勾选的视频或换用上下文更长的模型' + code)
  if (/insufficient_quota|insufficient_balance|余额不足|额度不足/i.test(detail))
    throw new ChatError('AI 服务额度不足，请检查账号余额' + code)
  if (/model_not_found|invalid_model|model.*does not exist|无可用渠道|模型不存在/i.test(detail))
    throw new ChatError('AI 服务没有可用的该模型，请核对模型名称和权限' + code)
  if (status === 404) throw new ChatError('未找到 Chat Completions 接口，请检查基础地址和模型名称' + code)
  if (status === 429) throw new ChatError('AI 服务限制了请求频率或额度，请稍后再试' + code)
  if ([408, 504, 524].includes(status) || /timed?[_ -]?out|timeout/i.test(detail))
    throw new ChatError('AI 服务或网关等待超时，可稍后重试或减少勾选' + code)
  if (status >= 500) throw new ChatError('AI 服务暂时不可用，请稍后重试' + code)
  throw new ChatError('AI 服务拒绝了请求，请检查模型和 Chat Completions 兼容性' + code)
}

function diagnostic(e: unknown, connected: boolean): Error {
  if (e instanceof ChatError) return e
  const cause = (e as { cause?: { code?: string } })?.cause?.code
  if (cause === 'ENOTFOUND' || cause === 'EAI_AGAIN')
    return new Error('无法解析 AI 接口域名，请检查地址和 DNS')
  if (cause === 'ECONNREFUSED') return new Error('AI 接口拒绝连接，请检查服务地址和端口')
  if (cause === 'UND_ERR_CONNECT_TIMEOUT') return new Error('连接 AI 接口超时，请检查地址和网络')
  if (cause === 'UND_ERR_HEADERS_TIMEOUT')
    return new Error('AI 服务迟迟没有返回响应头，请检查网关或模型状态')
  if (cause === 'UND_ERR_BODY_TIMEOUT') return new Error('AI 服务返回内容中断，未保存不完整的结果')
  if (/CERT|TLS|SSL/.test(cause || '')) return new Error('AI 接口的 HTTPS 证书验证失败，请检查服务证书')
  return new Error(
    connected ? '接收模型输出时连接中断，未保存不完整的结果' : '未收到 AI 接口的响应，请检查网络和服务状态',
  )
}

function parse(data: string) {
  try {
    return JSON.parse(data)
  } catch {
    throw new ChatError('AI 接口返回格式异常，请检查是否兼容 Chat Completions')
  }
}

// Handle standard SSE, including split UTF-8 characters, and providers that return ordinary JSON.
async function receive(
  response: Response,
  signal: AbortSignal,
  activity: () => void,
  progress: Chat['progress'],
) {
  if (!response.body) throw new ChatError('AI 接口未返回内容')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let stream = false
  let complete = false
  let output = ''
  let reasoning = false
  function consume(data: string) {
    if (!data) return
    if (data === '[DONE]') {
      complete = true
      return
    }
    const result = parse(data)
    if (result?.error) serviceError(200, JSON.stringify(result.error))
    const choice = result?.choices?.[0]
    if (!choice) return
    const reason = choice.finish_reason
    if (reason === 'length') throw new ChatError('模型输出被截断，请减少勾选的视频或调高模型输出上限')
    if (reason === 'content_filter') throw new ChatError('内容被 AI 服务拦截，未生成完整总结')
    if (reason && reason !== 'stop') throw new ChatError('模型未正常结束输出，未保存不完整的结果')
    const message = choice.delta ?? choice.message
    if (message?.reasoning_content || message?.reasoning) reasoning = true
    if (typeof message?.content === 'string') output += message.content
    if (reason === 'stop') complete = true
    progress?.(output.length, reasoning)
  }
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    while (!complete) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (value?.length) activity()
      buffer += decoder.decode(value, { stream: !done })
      if (!stream && /^(?:data:|:|event:|id:|retry:)/.test(buffer.trimStart())) stream = true
      if (stream) {
        const lines = buffer.split(/\r?\n/)
        buffer = done ? '' : lines.pop()!
        for (const line of lines) {
          const field = line.trimStart()
          if (field.startsWith('data:')) consume(field.slice(5).trim())
          if (complete) break
        }
      } else if (done) {
        consume(buffer.trim())
      }
      if (done) break
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
  if (stream && !complete) throw new ChatError('模型输出流提前中断，未保存不完整的结果')
  if (!output.trim()) throw new ChatError('模型未返回正文，请检查模型和接口配置')
  return output.trim()
}

export const idleLimit = 5 * 60 * 1000

export async function requestChat({ target, key, system, input, signal, request = fetch, progress }: Chat) {
  signal.throwIfAborted()
  const timeout = new AbortController()
  const combined = AbortSignal.any([signal, timeout.signal])
  const expire = () => timeout.abort()
  let timer = setTimeout(expire, idleLimit)
  const activity = () => {
    clearTimeout(timer)
    timer = setTimeout(expire, idleLimit)
  }
  let connected = false
  try {
    const response = await request(target.baseUrl + '/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal: combined,
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify({
        model: target.model,
        stream: true,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          { role: 'user', content: input },
        ],
      }),
    })
    connected = true
    activity()
    if (!response.ok) serviceError(response.status, await response.text().catch(() => ''))
    progress?.(0, false)
    const result = await receive(response, combined, activity, progress)
    combined.throwIfAborted()
    return result
  } catch (e) {
    signal.throwIfAborted()
    if (timeout.signal.aborted)
      throw Error(
        connected
          ? 'AI 接口连续 5 分钟没有返回新数据，已停止等待'
          : '等待 AI 接口响应超过 5 分钟，请检查模型或网关状态',
      )
    throw diagnostic(e, connected)
  } finally {
    clearTimeout(timer)
  }
}
