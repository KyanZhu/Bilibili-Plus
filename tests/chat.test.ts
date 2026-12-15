import test from 'node:test'
import assert from 'node:assert/strict'
import { requestChat, idleLimit } from '../src/chat'

const options = () => ({
  target: { baseUrl: 'https://example.test/v1', model: 'test' },
  input: '只回复 OK',
  key: 'fake_key',
  signal: new AbortController().signal,
})
const event = (content: string) =>
  'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\r\n\r\n'
const end = 'data: [DONE]\n\n'
const encoder = new TextEncoder()
const stream = (text: string) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of encoder.encode(text)) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
  )

test('以单次流式请求测试模型，兼容跨字节的中文、保活和推理片段，只保留正文', async () => {
  let calls = 0
  const states: [number, boolean][] = []
  const header = ': ping\r\n\r\ndata: {"choices":[{"delta":{"reasoning_content":"不写入正文"}}]}\n\n'
  const result = await requestChat({
    ...options(),
    progress: (n, r) => states.push([n, r]),
    request: async (_, init) => {
      calls++
      const body = JSON.parse(String(init?.body))
      assert.deepEqual(body, {
        stream: true,
        model: 'test',
        messages: [{ role: 'user', content: '只回复 OK' }],
      })
      return stream(header + event('完整') + event('内容') + end)
    },
  })
  assert.equal(result, '完整内容')
  assert.equal(calls, 1)
  assert.ok(states.some(([n, r]) => !n && r))
  assert.deepEqual(states.at(-1), [4, true])
})

test('累计耗时超过 3 分钟，持续收到数据时继续等待同一请求', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  const result = await requestChat({
    ...options(),
    request: async () => {
      calls++
      t.mock.timers.tick(190000)
      return stream(
        event('第') + event('二') + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      )
    },
    progress: (n) => {
      if (n > 0) t.mock.timers.tick(190000)
    },
  })
  assert.equal(result, '第二')
  assert.equal(calls, 1)
})

test('响应前和读取中均能识别空闲超时，支持取消，不重复请求', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let attempts = 0
  await assert.rejects(
    requestChat({
      ...options(),
      request: async (_, init) => {
        attempts++
        t.mock.timers.tick(idleLimit + 1)
        init?.signal?.throwIfAborted()
        return stream(event('未发送'))
      },
    }),
    /等待 AI 接口响应超过/,
  )
  for (const cancel of [true, false]) {
    const ctrl = new AbortController()
    await assert.rejects(
      requestChat({
        ...options(),
        signal: ctrl.signal,
        request: async () => {
          attempts++
          return new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(encoder.encode(event('半段正文')))
              },
            }),
          )
        },
        progress: (n) => {
          if (n) {
            if (cancel) ctrl.abort()
            else t.mock.timers.tick(idleLimit + 1)
          }
        },
      }),
      cancel ? /abort/i : /没有返回新数据/,
    )
  }
  assert.equal(attempts, 3)
})

test('连接中断、上游出错、空结果和不完整输出不能当作成功，诊断不回显密钥或请求内容', async () => {
  for (const [response, expected] of [
    [stream(event('缺少结束标记')), /提前中断/],
    [stream(event('前半段') + 'data: {"error":{"message":"fake_key private"}}\n\n' + end), /拒绝/],
    [stream('data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n'), /截断/],
    [stream('data: invalid private fake_key\n\n'), /格式异常/],
    [new Response('private fake_key', { status: 429 }), /429/],
    [new Response('private fake_key', { status: 504 }), /网关.*超时/],
    [Response.json({ error: { code: 'model_not_found', message: 'private fake_key' } }), /核对模型名称/],
    [Response.json({ choices: [] }), /未返回正文/],
  ] as const) {
    await assert.rejects(requestChat({ ...options(), request: async () => response }), (e: Error) => {
      assert.match(e.message, expected)
      assert.doesNotMatch(e.message, /private|fake_key/)
      return true
    })
  }
  await assert.rejects(
    requestChat({
      ...options(),
      request: async () => {
        throw new TypeError('fake_key', { cause: { code: 'ENOTFOUND' } })
      },
    }),
    /域名/,
  )
})
