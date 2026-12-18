// Linux 桌面自动化：通过 Chromium DevTools Protocol 驱动以 --remote-debugging-port 启动的 TRAE IDE。
// 不依赖屏幕坐标/OCR，也不需要抢焦点；Node 20 用内置 net 实现最小 WebSocket，Node 22+ 用全局 WebSocket。
import net from 'node:net'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'

export const cdpPort = () => Number(process.env.AGENT_DESK_TRAE_CDP_PORT || 9222)
const baseUrl = () => `http://127.0.0.1:${cdpPort()}`

export function linuxDesktopReady() {
  try {
    const code = `fetch(${JSON.stringify(baseUrl() + '/json/list')},{signal:AbortSignal.timeout(1500)}).then(r=>r.json()).then(a=>process.exit(Array.isArray(a)&&a.some(x=>x&&x.webSocketDebuggerUrl)?0:1)).catch(()=>process.exit(1))`
    return spawnSync(process.execPath, ['-e', code], { timeout: 3000 }).status === 0
  } catch {
    return false
  }
}

// ---- 最小 WebSocket 客户端（Node 20 没有全局 WebSocket） ----
class MiniSocket {
  constructor() {
    this.onmessage = null
    this.buf = Buffer.alloc(0)
    this.closed = false
  }
  open(url) {
    return new Promise((resolve, reject) => {
      const u = new URL(url)
      const key = randomBytes(16).toString('base64')
      const socket = net.connect(Number(u.port || 80), u.hostname)
      this.socket = socket
      let upgraded = false
      socket.on('connect', () => {
        socket.write(
          `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        )
      })
      socket.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk])
        if (!upgraded) {
          const i = this.buf.indexOf('\r\n\r\n')
          if (i < 0) return
          const head = this.buf.subarray(0, i).toString()
          this.buf = this.buf.subarray(i + 4)
          if (!/^HTTP\/1\.1 101/.test(head)) return reject(new Error('WebSocket 握手失败'))
          upgraded = true
          resolve()
        }
        this._parse()
      })
      socket.on('error', (err) => {
        if (!upgraded) reject(err)
        this.closed = true
      })
      socket.on('close', () => {
        this.closed = true
      })
    })
  }
  _parse() {
    while (true) {
      if (this.buf.length < 2) return
      const fin = this.buf[0] & 0x80
      const opcode = this.buf[0] & 0x0f
      const masked = this.buf[1] & 0x80
      let len = this.buf[1] & 0x7f
      let off = 2
      if (len === 126) {
        if (this.buf.length < 4) return
        len = this.buf.readUInt16BE(2)
        off = 4
      } else if (len === 127) {
        if (this.buf.length < 10) return
        len = Number(this.buf.readBigUInt64BE(2))
        off = 10
      }
      let mask = null
      if (masked) {
        if (this.buf.length < off + 4) return
        mask = this.buf.subarray(off, off + 4)
        off += 4
      }
      if (this.buf.length < off + len) return
      let payload = this.buf.subarray(off, off + len)
      this.buf = this.buf.subarray(off + len)
      if (mask) payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]))
      if (opcode === 1 || opcode === 0) {
        // 单帧文本（CDP 不拆帧）；opcode 0 为续帧，按文本拼
        if (fin || true) this.onmessage?.(payload.toString('utf8'))
      } else if (opcode === 8) {
        this.close()
      } else if (opcode === 9) {
        this._write(10, payload)
      }
    }
  }
  _write(opcode, payload) {
    const mask = randomBytes(4)
    let header
    if (payload.length < 126) {
      header = Buffer.from([0x80 | opcode, 0x80 | payload.length])
    } else if (payload.length < 65536) {
      header = Buffer.alloc(4)
      header[0] = 0x80 | opcode
      header[1] = 0x80 | 126
      header.writeUInt16BE(payload.length, 2)
    } else {
      header = Buffer.alloc(10)
      header[0] = 0x80 | opcode
      header[1] = 0x80 | 127
      header.writeBigUInt64BE(BigInt(payload.length), 2)
    }
    const masked = Buffer.allocUnsafe(payload.length)
    for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4]
    this.socket.write(Buffer.concat([header, mask, masked]))
  }
  send(text) {
    if (!this.closed) this._write(1, Buffer.from(text, 'utf8'))
  }
  close() {
    if (this.closed) return
    this.closed = true
    try {
      this._write(8, Buffer.alloc(0))
    } catch {}
    try {
      this.socket.end()
    } catch {}
  }
}

class Cdp {
  constructor(transport) {
    this.transport = transport
    this.nextId = 1
    this.pending = new Map()
    this.closed = false
    transport.onmessage = (text) => this._onMessage(text)
  }
  _onMessage(text) {
    let msg
    try {
      msg = JSON.parse(text)
    } catch {
      return
    }
    if (msg.id && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id)
      this.pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message || 'CDP 命令失败'))
      else p.resolve(msg.result)
    }
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('CDP 已关闭'))
      const id = this.nextId++
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error('CDP 超时：' + method))
      }, 15000)
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      try {
        this.transport.send(JSON.stringify({ id, method, params }))
      } catch (e) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(e)
      }
    })
  }
  close() {
    if (this.closed) return
    this.closed = true
    try {
      this.transport.close()
    } catch {}
    for (const p of this.pending.values()) p.reject(new Error('CDP 已关闭'))
    this.pending.clear()
  }
}

async function connectCdp(wsUrl) {
  let transport
  if (typeof globalThis.WebSocket === 'function' && !process.env.AGENT_DESK_TRAE_RAW_WS) {
    const ws = new WebSocket(wsUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true })
      ws.addEventListener('error', () => reject(new Error('无法连接 TRAE 调试端口')), { once: true })
    })
    transport = {
      onmessage: null,
      send: (s) => ws.send(s),
      close: () => {
        try {
          ws.close()
        } catch {}
      },
    }
    ws.addEventListener('message', (e) => transport.onmessage?.(typeof e.data === 'string' ? e.data : String(e.data)))
  } else {
    const sock = new MiniSocket()
    await sock.open(wsUrl)
    transport = {
      onmessage: null,
      send: (s) => sock.send(s),
      close: () => sock.close(),
    }
    sock.onmessage = (s) => transport.onmessage?.(s)
  }
  return new Cdp(transport)
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res?.exceptionDetails) throw new Error('页面脚本执行失败：' + (res.exceptionDetails.text || ''))
  return res?.result?.value
}

const err = (message, code = 'desktop_error') => Object.assign(Error(message), { code })

let active = false
export async function runLinuxDesktop({ prompt, signal, timeoutMs = 180000 }) {
  if (active) throw err('TRAE 桌面正在处理另一任务', 'desktop_busy')
  active = true
  let cdp = null
  const deadline = Date.now() + timeoutMs
  const sleep = (ms) => {
    if (signal?.aborted) return Promise.reject(err('已停止等待 TRAE'))
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(t)
        reject(err('已停止等待 TRAE'))
      }
      const t = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }
  try {
    let pages
    try {
      const res = await fetch(baseUrl() + '/json/list', { signal: AbortSignal.timeout(2000) })
      pages = await res.json()
    } catch {
      throw err(`未检测到 TRAE 调试端口 ${cdpPort()}：请用启动脚本带 --remote-debugging-port 启动 TRAE`)
    }
    const id = randomUUID()
    const begin = 'BEGIN-' + id
    const end = 'END-' + id
    const task =
      prompt +
      '\n\n仅进行文字分析，无需工具。第一行输出 BEGIN- 紧接编号，最后一行输出 END- 紧接同一编号。正文放在两行之间。编号：' +
      id
    // 找到聊天面板所在的页面
    for (const p of Array.isArray(pages) ? pages : []) {
      if (!p?.webSocketDebuggerUrl || (p.type && p.type !== 'page')) continue
      let probe = null
      try {
        probe = await connectCdp(p.webSocketDebuggerUrl)
        if (await evalJs(probe, `!!document.querySelector('.chat-input-v2-input-box-editable')`)) {
          cdp = probe
          break
        }
        probe.close()
      } catch {
        try {
          probe?.close()
        } catch {}
      }
    }
    if (!cdp) throw err('请打开 TRAE 聊天面板')
    const getInputText = () =>
      evalJs(
        cdp,
        `(()=>{const el=document.querySelector('.chat-input-v2-input-box-editable');return el?((el.innerText||el.textContent)||''):null})()`,
      )
    const existing = await getInputText()
    if (existing === null) throw err('请打开 TRAE 聊天面板')
    if (String(existing).trim()) throw err('TRAE 输入框有未发送的草稿')
    // 聚焦并全选清空占位，再插入任务文本（走 CDP 输入，触发前端真实输入事件）
    await evalJs(
      cdp,
      `(()=>{const el=document.querySelector('.chat-input-v2-input-box-editable');el.focus();const sel=window.getSelection();const r=document.createRange();r.selectNodeContents(el);sel.removeAllRanges();sel.addRange(r);return true})()`,
    )
    await cdp.send('Input.insertText', { text: task })
    const tail = task.slice(-36)
    let inserted = false
    for (let i = 0; i < 30 && !inserted; i++) {
      const v = await getInputText()
      if (v && String(v).includes(tail)) inserted = true
      else await sleep(100)
    }
    if (!inserted) throw err('未确认任务写入 TRAE 输入框，已停止发送')
    // 回车发送；若输入框未清空再兜底点一次发送按钮
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      text: '\r',
    })
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    })
    const cleared = async () => {
      for (let i = 0; i < 20; i++) {
        const v = await getInputText()
        if (v !== null && (String(v).trim() === '' || !String(v).includes(tail))) return true
        await sleep(100)
      }
      return false
    }
    let sent = await cleared()
    if (!sent) {
      const clicked = await evalJs(
        cdp,
        `(()=>{const el=document.querySelector('.chat-input-v2-input-box-editable');if(!el)return false;let p=el;for(let i=0;i<12&&p;i++){if(String(p.className||'').includes('messageInputContainer'))break;p=p.parentElement}const root=p||document;const btns=[...root.querySelectorAll('button')].filter(b=>{const n=(b.getAttribute('aria-label')||'')+' '+(b.title||'')+' '+(b.innerText||'');return /发送|send/i.test(n)});if(btns.length===1){btns[0].click();return true}return false})()`,
      )
      if (clicked) sent = await cleared()
    }
    if (!sent) throw err('未能确认 TRAE 已发送，请检查输入框')
    while (Date.now() < deadline) {
      if (signal?.aborted) throw err('已停止等待 TRAE')
      const text = await evalJs(cdp, `document.body ? document.body.innerText : ''`)
      if (text) {
        const a = String(text).indexOf(begin)
        if (a >= 0) {
          const b = String(text).indexOf(end, a + begin.length)
          if (b >= 0) {
            const reply = String(text).slice(a + begin.length, b).trim()
            if (reply) return { text: reply, model: 'TRAE 桌面' }
          }
        }
      }
      await sleep(500)
    }
    throw err('TRAE 桌面任务超时')
  } catch (e) {
    if (signal?.aborted) throw err('已停止等待 TRAE')
    if (e?.code === 'desktop_error' || e?.code === 'desktop_busy') throw e
    throw err(e?.message || 'TRAE 桌面执行失败')
  } finally {
    active = false
    try {
      cdp?.close()
    } catch {}
  }
}
