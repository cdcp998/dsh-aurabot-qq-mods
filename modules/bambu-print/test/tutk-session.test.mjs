// test/tutk-session.test.mjs —— 云端画面会话层：就绪判定、轮询、串行闸门、失败归类。
//
// 这组用例盯的是 2026-11 修的「前面能出图、后面就不行了」：
//   · 铸码 ≠ 就绪（要等 ipcam.tutk_server 翻成 enable）；
//   · 打印机不报这个字段时不能一直等；
//   · 同一台打印机不能同时跑两个抓帧。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  tutkServerStateOf, waitTutkReady, createSerialGate, isRetriableTutkFailure,
  TUTK_EXIT_CODES, TUTK_READY_STATE, TUTK_NOT_READY,
  prepareRejectionOf, PREPARE_ERR_SECURED,
} from '../lib/tutk-session.mjs'

/* ---------------- tutkServerStateOf ---------------- */

test('tutkServerStateOf：只认 report.ipcam.tutk_server，大小写和空白都归一', () => {
  assert.equal(tutkServerStateOf({ ipcam: { tutk_server: 'enable' } }), 'enable')
  assert.equal(tutkServerStateOf({ ipcam: { tutk_server: ' ENABLE ' } }), 'enable')
  assert.equal(tutkServerStateOf({ ipcam: { tutk_server: 'disable' } }), 'disable')
  assert.equal(tutkServerStateOf({ ipcam: { tutk_server: true } }), 'enable')
  assert.equal(tutkServerStateOf({ ipcam: { tutk_server: false } }), 'disable')
  assert.equal(tutkServerStateOf({ ipcam: { tutk_server: 1 } }), 'enable')
})

test('tutkServerStateOf：没有这个字段一律返回空串（老固件不能当成 disable）', () => {
  for (const report of [null, undefined, {}, { ipcam: null }, { ipcam: {} }, { print: { gcode_state: 'RUNNING' } }, 'x']) {
    assert.equal(tutkServerStateOf(report), '', JSON.stringify(report) + ' 不该被读成任何状态')
  }
  // 真实报文把 ipcam 放在 print 里面 —— 这一条必须读得到，否则生产里永远是「没上报」
  assert.equal(tutkServerStateOf({ print: { ipcam: { tutk_server: 'enable' } } }), 'enable')
  assert.equal(tutkServerStateOf({ print: { ipcam: { tutk_server: 'disable' } } }), 'disable')
})

/* ---------------- waitTutkReady ---------------- */

test('waitTutkReady：第一次探到 enable 就立刻返回，不再等', async () => {
  let calls = 0
  const r = await waitTutkReady({
    probe: async () => { calls += 1; return 'enable' },
    deadlineMs: 5000,
  })
  assert.equal(r.ready, true)
  assert.equal(r.supported, true)
  assert.equal(r.observed, 'enable')
  assert.equal(calls, 1, '已经就绪就不该再探第二次')
})

test('waitTutkReady：先 disable 后 enable —— 等到了就放行', async () => {
  const states = ['disable', 'disable', 'enable']
  let i = 0
  const r = await waitTutkReady({
    probe: async () => states[Math.min(i++, states.length - 1)],
    deadlineMs: 5000,
    intervalMs: 1,
  })
  assert.equal(r.ready, true)
  assert.equal(r.probes, 3)
})

test('waitTutkReady：一直是 disable → 到期返回「报了字段但没就绪」', async () => {
  let now = 0
  const r = await waitTutkReady({
    probe: async () => 'disable',
    deadlineMs: 1000,
    intervalMs: 100,
    now: () => now,
    sleep: async (ms) => { now += ms },
  })
  assert.equal(r.ready, false)
  assert.equal(r.supported, true, '打印机报了这个字段，只是还没就绪')
  assert.equal(r.observed, 'disable')
})

test('waitTutkReady：打印机根本不报这个字段 → 只给一小段缓冲，不烧掉整个 deadline', async () => {
  let now = 0
  const r = await waitTutkReady({
    probe: async () => '',
    deadlineMs: 5000,
    intervalMs: 100,
    unsupportedGraceMs: 500,
    now: () => now,
    sleep: async (ms) => { now += ms },
  })
  assert.equal(r.ready, false)
  assert.equal(r.supported, false, '没有就绪信号时不能当成「打印机说 disable」')
  assert.equal(now, 500, '没有信号就只等缓冲时间，不能等满 5 秒')
  assert.equal(now < 5000, true)
})

test('waitTutkReady：probe 抛错当作「这次没探到」，不把异常抛给上层', async () => {
  let now = 0
  const r = await waitTutkReady({
    probe: async () => { throw new Error('mqtt 断了') },
    deadlineMs: 400,
    intervalMs: 100,
    unsupportedGraceMs: 400,
    now: () => now,
    sleep: async (ms) => { now += ms },
  })
  assert.equal(r.ready, false)
  assert.equal(r.supported, false)
})

test('waitTutkReady：没有 probe 时直接返回未就绪，不挂起', async () => {
  const r = await waitTutkReady({ deadlineMs: 5000 })
  assert.equal(r.ready, false)
  assert.equal(r.probes, 0)
})

/* ---------------- createSerialGate ---------------- */

test('createSerialGate：同一个 key 串行，不同 key 并行', async () => {
  const gate = createSerialGate()
  const log = []
  const job = (name, ms) => async () => {
    log.push('start:' + name)
    await new Promise((r) => setTimeout(r, ms))
    log.push('end:' + name)
    return name
  }
  const a = gate.run('p1', job('a', 20))
  const b = gate.run('p1', job('b', 5))
  const c = gate.run('p2', job('c', 5))
  const results = await Promise.all([a, b, c])
  assert.deepEqual(results, ['a', 'b', 'c'])
  // 同一个 key：b 必须在 a 结束之后才开始
  assert.equal(log.indexOf('start:b') > log.indexOf('end:a'), true, '同一台打印机的两次抓帧不能重叠')
  assert.equal(log.indexOf('start:a') < log.indexOf('end:a'), true)
  // 不同 key：c 不用等 a，a 还没结束它就该开始了
  assert.equal(log.indexOf('start:c') < log.indexOf('end:a'), true, '不同打印机之间不该互相排队')
})

test('createSerialGate：前一个失败不会卡住后面的', async () => {
  const gate = createSerialGate()
  const failed = gate.run('p', async () => { throw new Error('boom') })
  await assert.rejects(failed, /boom/)
  const ok = await gate.run('p', async () => 'fine')
  assert.equal(ok, 'fine')
  assert.equal(gate.size(), 0, '链条跑完要自己清理，不能无限增长')
})

/* ---------------- 失败归类 ---------------- */

test('TUTK_EXIT_CODES：和 C 桥的 return 值一一对应', () => {
  assert.deepEqual({ ...TUTK_EXIT_CODES }, {
    2: 'BRIDGE_USAGE',
    3: 'NO_BAMBUSOURCE',
    4: 'TUTK_CREATE_FAILED',
    5: 'TUTK_OPEN_FAILED',
    6: 'TUTK_START_FAILED',
    7: 'DUMP_FAILED',
    8: 'NO_SAMPLES',
  })
})

test('isRetriableTutkFailure：抢跑 / 窗口刚关这类值得重铸再试，缺库 / 用法错误不值得', () => {
  for (const code of ['TUTK_OPEN_FAILED', 'TUTK_START_FAILED', 'NO_SAMPLES', 'TIMEOUT', 'FFMPEG_FAILED', 'TUTK_CREATE_FAILED']) {
    assert.equal(isRetriableTutkFailure(code), true, code + ' 应当可重试')
  }
  for (const code of ['NO_BAMBUSOURCE', 'NO_BRIDGE', 'BRIDGE_HASH_MISMATCH', 'BRIDGE_FAILED', 'NO_TOKEN', 'BAD_INPUT', 'BRIDGE_USAGE']) {
    assert.equal(isRetriableTutkFailure(code), false, code + ' 不该重试')
  }
})

/* ---------------- prepare 回执判定 ---------------- */

test('prepareRejectionOf：真机那份 84033543 回执要被认出来（明文 ttcode + err_code）', () => {
  // 这条是 2026-11-15 一台 A1 的真实回执，原样贴进来
  const liveview = {
    sequence_id: '0', command: 'prepare', ttcode: 'MHYH12AAKKF6B4YA111A',
    passwd: '0f9252', authkey: '50104786', region: 'cn', err_code: 84033543,
  }
  assert.equal(prepareRejectionOf(liveview, 'MHYH12AAKKF6B4YA111A'), 'PREPARE_SECURED')
  assert.equal(PREPARE_ERR_SECURED, 84033543)
})

test('prepareRejectionOf：成功回执（带 ttcode_enc / result:succeed）不能误判成拒绝', () => {
  assert.equal(prepareRejectionOf({ command: 'prepare', result: 'succeed', ttcode_enc: 'x'.repeat(684) }, 'U1'), '')
  assert.equal(prepareRejectionOf({ command: 'prepare', ttcode_enc: 'abc' }, 'U1'), '')
})

test('prepareRejectionOf：上一轮的残影不能拿来判定这一次（ttcode 对不上就返回空）', () => {
  const stale = { command: 'prepare', ttcode: 'OLDTOKEN', err_code: 84033543 }
  assert.equal(prepareRejectionOf(stale, 'NEWTOKEN'), '', '旧回执不能判死新一轮')
  // 对上了才算
  assert.equal(prepareRejectionOf({ ...stale, ttcode: 'NEWTOKEN' }, 'NEWTOKEN'), 'PREPARE_SECURED')
})

test('prepareRejectionOf：空壳回执（只有 command/result:""）单独归类，别混成「安全模式」', () => {
  assert.equal(prepareRejectionOf({ command: 'prepare', result: '' }, 'U1'), 'PREPARE_EMPTY')
  assert.equal(prepareRejectionOf(null, 'U1'), '')
  assert.equal(prepareRejectionOf({}, 'U1'), '')
})

test('常量：就绪值是 enable，未就绪有自己的 code（不能和「没画面」混为一谈）', () => {
  assert.equal(TUTK_READY_STATE, 'enable')
  assert.equal(TUTK_NOT_READY, 'TUTK_NOT_READY')
  assert.notEqual(TUTK_NOT_READY, 'NO_SAMPLES')
})
