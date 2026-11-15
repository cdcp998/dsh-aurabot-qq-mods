// lib/tutk-session.mjs —— 云端画面（TUTK）抓帧的「会话层」：就绪判定、串行化、失败归类。
//
// 为什么需要这一层（2026-11 修「前面能出图、后面就不行了」）：
//
//   1) 铸码成功 ≠ 打印机就绪。`POST /user/ttcode` 只是让云端把一张 signed
//      `liveview.prepare` 推给打印机；打印机把 `ipcam.tutk_server` 置成 "enable"
//      之后才会接受 TUTK 会话。stock 插件是「拿到 prepare 回执后才把 URL 交给播放器」，
//      提前开会话必然失败（OBN research/08.11-camera.md §8.11.2 "Readiness"、
//      research/06.07-tutk.md §6.7.1）。
//      本模块以前是「铸完码立刻起桥」——等于跟打印机抢时间。撞上打印机还开着的旧窗口
//      就出图（所以「前面可以正常获取图片」），窗口一关就必然抢跑失败（所以「后面不行了」）。
//
//   2) ttcode 是**一次性**的（同上 §8.11.2："Tokens are single-use"）。失败后用同一个
//      URL 重试没有意义，必须重新铸码。
//
//   3) enable 窗口大约 9 分钟就关（§6.7.1：X2D ~9 分钟、P2S ~9.5 分钟），关掉之后
//      `Bambu_Open` 直接 -13，直到下一次铸码。所以「等一等再试」是有效的，但不能复用旧码。
//
//   4) 同一个打印机同时只该开一个 TUTK 会话（Studio 的每个消费者各铸各的码、各开各的会话）。
//      本模块以前没有串行化：两个人同时拍照会同时开两个会话，互相挤掉。
//
// 本文件只放**纯函数 / 与网络无关的小工具**，方便单测；真正的抓帧编排在 index.mjs。

/** 打印机 report 里表示「TUTK 服务端已就绪」的字段。 */
export const TUTK_SERVER_STATE_KEYS = ['ipcam', 'tutk_server']
/** 就绪值（Bambu 固件用字符串 "enable"）。 */
export const TUTK_READY_STATE = 'enable'
/** 明确表示「还没就绪」的值。 */
export const TUTK_DISABLED_STATE = 'disable'

/**
 * 从打印机 report 里读 TUTK 服务端状态。
 *
 * 只认 `report.ipcam.tutk_server`；老固件可能完全不报这个字段，那就返回 ''，
 * 上层据此判断「这台打印机没有就绪信号」，改用固定等待而不是一直轮询。
 *
 * @param {any} report push_status 合并后的 report
 * @returns {'enable'|'disable'|''} 归一化后的状态；没有该字段时是 ''
 */
export function tutkServerStateOf (report) {
  if (!report || typeof report !== 'object') return ''
  // 真实报文是 {"print":{"ipcam":{...}}}，不是顶层 ipcam —— 以前只认顶层，
  // 结果这个判据在生产里永远读到空串（「打印机没上报」），诊断也跟着误导人。
  // 顶层 ipcam 留着兼容老形状和测试桩。
  const print = report.print
  const nested = (print && typeof print === 'object' && print.ipcam && typeof print.ipcam === 'object') ? print.ipcam : null
  const ipcam = nested || report.ipcam
  if (!ipcam || typeof ipcam !== 'object') return ''
  const raw = ipcam.tutk_server
  if (typeof raw === 'string') {
    const value = raw.trim().toLowerCase()
    return value
  }
  if (typeof raw === 'boolean') return raw ? TUTK_READY_STATE : TUTK_DISABLED_STATE
  if (typeof raw === 'number') return raw ? TUTK_READY_STATE : TUTK_DISABLED_STATE
  return ''
}

/** 打印机拒绝 prepare 的错误码：安全模式只认加密过的 ttcode_enc。 */
export const PREPARE_ERR_SECURED = 84033543

/**
 * 判断云端推下来的 `prepare` 回执是不是**明确拒绝了这一枚 ttcode**。
 *
 * 成功的样子（OBN research/10.03）：回执带 `ttcode_enc`（684 字符）+`result:"succeed"`。
 * 被拒的样子：回执带**明文 `ttcode`** + `err_code: 84033543`，且没有 `ttcode_enc`。
 * 只有 `{command, result:""}` 说明云端推了个空壳，打印机没法用。
 *
 * 为什么要比对 ttcode：report 是**累积合并**的，上一次失败的 `liveview` 会一直留着。
 * 只有回执里的 ttcode 和刚铸出来的 uid 一致，才能断定「拒绝的是这一次」，而不是旧残影。
 *
 * @param {any} liveview 回执对象
 * @param {string} expectedUid 刚铸出来的 uid
 * @returns {''|'PREPARE_SECURED'|'PREPARE_EMPTY'|'PREPARE_ERR'}
 */
export function prepareRejectionOf (liveview, expectedUid) {
  if (!liveview || typeof liveview !== 'object') return ''
  const expected = String(expectedUid || '')
  const echoed = String(liveview.ttcode || '')
  // 回执里带了 ttcode 又不是这一枚 → 是上一轮的残影，不能拿来判定
  if (expected && echoed && echoed !== expected) return ''
  if (!expected && !echoed) return ''
  if (Number(liveview.err_code) === PREPARE_ERR_SECURED) return 'PREPARE_SECURED'
  if (Number(liveview.err_code)) return 'PREPARE_ERR'
  if (liveview.ttcode_enc) return ''
  if (String(liveview.result || '').toLowerCase() === 'succeed') return ''
  // 既没加密凭据、也没说成功：云端推了个空壳
  if (!echoed && liveview.command) return 'PREPARE_EMPTY'
  return ''
}

/**
 * 轮询等打印机把 TUTK 服务端打开。
 *
 * 三种结局，调用方要区别对待：
 *   · `ready: true`                  —— 可以起桥了；
 *   · `ready: false, supported: true` —— 打印机报了这个字段但一直是 disable：这次别起桥，
 *                                        重新铸码再来一轮；
 *   · `ready: false, supported: false`—— 打印机根本不报这个字段（老固件）：不能一直等，
 *                                        等一小段固定时间就交给桥去试。
 *
 * @param {{probe:Function, deadlineMs?:number, intervalMs?:number, unsupportedGraceMs?:number,
 *   now?:Function, sleep?:Function}} opts
 * @returns {Promise<{ready:boolean, supported:boolean, observed:string, probes:number}>}
 */
export async function waitTutkReady (opts = {}) {
  const probe = typeof opts.probe === 'function' ? opts.probe : null
  if (!probe) return { ready: false, supported: false, observed: '', probes: 0 }
  const now = typeof opts.now === 'function' ? opts.now : Date.now
  const sleep = typeof opts.sleep === 'function'
    ? opts.sleep
    : (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const deadlineMs = Math.max(0, Number(opts.deadlineMs) || 0)
  const intervalMs = Math.max(50, Number(opts.intervalMs) || 250)
  // 没有就绪信号时只给一小段「别太快」的缓冲，不把整个 deadline 烧掉
  const graceMs = Math.max(0, Number(opts.unsupportedGraceMs) || 600)

  const startedAt = now()
  let supported = false
  let observed = ''
  let probes = 0
  for (;;) {
    probes += 1
    let state = ''
    try {
      state = String((await probe()) || '')
    } catch {
      state = ''
    }
    if (state) {
      supported = true
      observed = state
    }
    if (state === TUTK_READY_STATE) return { ready: true, supported: true, observed: state, probes }
    const limit = supported ? deadlineMs : Math.min(deadlineMs, graceMs)
    if (now() - startedAt >= limit) break
    await sleep(intervalMs)
  }
  return { ready: false, supported, observed, probes }
}

/**
 * 桥的退出码 → 语义。和 assets/tutk-bridge/bambu-tutk-bridge.c 的 return 值一一对应。
 * 注意：C 桥把「Bambu_Open / StartStream 一直 would_block 到超时」当成继续往下走，
 * 所以**没就绪**最终往往表现成 8（没有样本），而不是 5/6。上层要按「可重试」处理。
 */
export const TUTK_EXIT_CODES = Object.freeze({
  2: 'BRIDGE_USAGE',
  3: 'NO_BAMBUSOURCE',
  4: 'TUTK_CREATE_FAILED',
  5: 'TUTK_OPEN_FAILED',
  6: 'TUTK_START_FAILED',
  7: 'DUMP_FAILED',
  8: 'NO_SAMPLES',
})

/** 这些失败换一张新 ttcode 再来一次是有意义的（瞬时 / 抢跑 / 窗口刚关）。 */
const RETRIABLE = new Set([
  'TUTK_CREATE_FAILED',
  'TUTK_OPEN_FAILED',
  'TUTK_START_FAILED',
  'NO_SAMPLES',
  'EMPTY_DUMP',
  'TIMEOUT',
  'FFMPEG_FAILED',
  'BAD_JPEG',
  'NO_DUMP',
])

/** 这些失败再试也没用，直接如实报给用户。 */
export function isRetriableTutkFailure (code) {
  return RETRIABLE.has(String(code || ''))
}

/**
 * 「等打印机就绪」这条路径上被判定的失败：这次根本没起桥，必须重新铸码。
 * 单独一个 code，方便上层说清楚「不是没画面，是还没准备好」。
 */
export const TUTK_NOT_READY = 'TUTK_NOT_READY'

/**
 * 按 key 串行执行异步任务（同一个打印机同时只跑一个抓帧）。
 *
 * 没有它的话，两个人同时发「/打印机 拍照」会同时铸码、同时起桥，
 * 在打印机上抢同一个 TUTK 会话，两边都更容易失败。
 *
 * @returns {{run:<T>(key:string, task:()=>Promise<T>)=>Promise<T>, size:()=>number}}
 */
export function createSerialGate () {
  const chains = new Map()
  return {
    run (key, task) {
      const k = String(key == null ? '' : key)
      const prev = chains.get(k) || Promise.resolve()
      // 前一个失败也要继续排队，否则一次异常会把后面的全部卡死
      const next = prev.then(() => task(), () => task())
      // 存进链条的那一份**永远不 reject**：它只是「上一棒跑完了」的信号，
      // 没有人 await 它。让它 reject 会变成 unhandledRejection（测试里直接判失败）。
      // 调用方拿到的是原始 next，该抛的错照抛。
      const settled = next.then(
        (value) => { if (chains.get(k) === settled) chains.delete(k); return value },
        () => { if (chains.get(k) === settled) chains.delete(k) },
      )
      chains.set(k, settled)
      return next
    },
    size () {
      return chains.size
    },
  }
}
