// test/tutk.test.mjs —— TUTK 云画面：铸码、URL、桥接抓帧、错误与脱敏。
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  buildTutkUrl, parseTutkUrl, mintTutcode, looksLikeTutkUid, TUTK_URL_PREFIX,
  buildTutkPoPHeaders,
} from '../lib/tutk.mjs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { X509Certificate, publicDecrypt, constants as cryptoConstants } from 'node:crypto'
import { generateSelfSignedCert } from '../lib/tls-cert.mjs'

const TOKEN = 'eyJ-CLOUD-TOKEN-do-not-print-1234567890'
const UID = 'ABCDEFGHIJKLMNOPQRST'
const AUTHKEY = 'a1b2c3d4'
const PASSWD = 'p@ssw0rd'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0xff, 0xd9])

test('buildTutkUrl / parseTutkUrl 往返，region 归一', () => {
  const url = buildTutkUrl({ uid: UID, authkey: AUTHKEY, passwd: PASSWD, region: 'cn' })
  assert.ok(url.startsWith(TUTK_URL_PREFIX + '?'))
  const parsed = parseTutkUrl(url)
  assert.equal(parsed.uid, UID)
  assert.equal(parsed.authkey, AUTHKEY)
  assert.equal(parsed.passwd, PASSWD)
  assert.equal(parsed.region, 'cn')
  assert.equal(new URLSearchParams(url.split('?')[1]).get('region'), 'cn')
  assert.throws(() => buildTutkUrl({}), /uid/)
  assert.throws(() => parseTutkUrl('https://example.com'), /TUTK/)
  assert.throws(() => parseTutkUrl('bambu:///tutk?region=us'), /uid/)
})

test('looksLikeTutkUid 宽松校验', () => {
  assert.equal(looksLikeTutkUid(UID), true)
  assert.equal(looksLikeTutkUid('short'), false)
  assert.equal(looksLikeTutkUid(''), false)
})

test('mintTutcode：成功解析 ttcode/authkey/passwd，请求头带 Bearer 且不回显 token', async () => {
  let seen = null
  const fetchImpl = async (url, init) => {
    seen = { url, init }
    return {
      status: 200,
      async text () { return JSON.stringify({ ttcode: UID, authkey: AUTHKEY, passwd: PASSWD, region: 'us' }) },
    }
  }
  const r = await mintTutcode({ accessToken: TOKEN, serial: '01S00A123456789', region: 'us', fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.uid, UID)
  assert.equal(r.url, buildTutkUrl({ uid: UID, authkey: AUTHKEY, passwd: PASSWD, region: 'us' }))
  assert.match(seen.url, /\/v1\/iot-service\/api\/user\/ttcode$/)
  assert.equal(seen.init.method, 'POST')
  assert.equal(seen.init.headers.Authorization, 'Bearer ' + TOKEN)
  assert.equal(JSON.parse(seen.init.body).dev_id, '01S00A123456789')
  assert.equal(JSON.stringify(r).includes(TOKEN), false, '返回值不能带 token')
})

test('mintTutcode：兼容 data 包裹与 uid 字段', async () => {
  const fetchImpl = async () => ({ status: 200, async text () { return JSON.stringify({ data: { uid: UID, auth_key: AUTHKEY, password: PASSWD, region: 'eu' } }) } })
  const r = await mintTutcode({ accessToken: TOKEN, serial: 'SN', region: 'eu', fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.region, 'eu')
})

test('mintTutcode：无 token / 无 serial / HTTP 401 / 非 JSON / 缺 uid 都给明确错误且不含秘密', async () => {
  assert.equal((await mintTutcode({ serial: 'SN' })).code, 'NO_TOKEN')
  assert.equal((await mintTutcode({ accessToken: TOKEN })).code, 'NO_SERIAL')
  const cases = [
    [{ status: 401, async text () { return '' } }, 'HTTP', /令牌无效/],
    [{ status: 500, async text () { return '' } }, 'HTTP', /暂时不可用/],
    [{ status: 200, async text () { return '<html>' } }, 'BAD_JSON', /无法解析/],
    [{ status: 200, async text () { return JSON.stringify({ authkey: 'x' }) } }, 'NO_UID', /uid/],
    [{ status: 200, async text () { return JSON.stringify({ ttcode: UID }) } }, 'NO_SECRETS', /不完整/],
  ]
  for (const [res, code, re] of cases) {
    const r = await mintTutcode({ accessToken: TOKEN, serial: 'SN', fetchImpl: async () => res })
    assert.equal(r.ok, false)
    assert.equal(r.code, code)
    assert.match(r.error, re)
    assert.equal(r.error.includes(TOKEN), false)
  }
})

test('buildTutkPoPHeaders：本地 RSA 签名可公钥还原为 13 位毫秒时间戳，cert_id 采用 issuer:serial', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tutk-pop-'))
  try {
    const pair = generateSelfSignedCert({ commonName: 'GLOF3813734089-test', org: 'GLOF3813734089.bambulab.com', keyType: 'rsa' })
    const certPath = path.join(dir, 'app.pem')
    const keyPath = path.join(dir, 'app-key.pem')
    await writeFile(certPath, pair.certPem)
    await writeFile(keyPath, pair.keyPem)
    const r = await buildTutkPoPHeaders({ certPath, keyPath, osType: 'linux', now: () => 1730000000123 })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(r.configured, true)
    assert.equal(r.headers['X-BBL-OS-Type'], 'linux')
    const cert = new X509Certificate(pair.certPem)
    assert.equal(r.headers['x-bbl-app-certification-id'], cert.issuer + ':' + cert.serialNumber.toLowerCase())
    const timestamp = publicDecrypt({ key: cert.publicKey, padding: cryptoConstants.RSA_PKCS1_PADDING }, Buffer.from(r.headers['x-bbl-device-security-sign'], 'base64')).toString()
    assert.equal(timestamp, '1730000000123')
    assert.equal(r.headers['X-BBL-Executable-info'], '{}')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('buildTutkPoPHeaders：缺配置不发送伪 PoP；只配一半 fail-closed；证书密钥必须匹配', async () => {
  assert.deepEqual(await buildTutkPoPHeaders({}), { ok: true, configured: false, headers: {} })
  assert.equal((await buildTutkPoPHeaders({ certPath: 'cert.pem' })).code, 'POP_CONFIG_INCOMPLETE')
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tutk-pop-'))
  try {
    const a = generateSelfSignedCert({ commonName: 'a' })
    const b = generateSelfSignedCert({ commonName: 'b' })
    const certPath = path.join(dir, 'a.pem')
    const keyPath = path.join(dir, 'b-key.pem')
    await writeFile(certPath, a.certPem)
    await writeFile(keyPath, b.keyPem)
    const mismatch = await buildTutkPoPHeaders({ certPath, keyPath })
    assert.equal(mismatch.code, 'POP_KEY_MISMATCH')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('buildTutkPoPHeaders：Windows leaf 没有真实 executable-info 时拒绝发 PoP', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tutk-pop-'))
  try {
    const pair = generateSelfSignedCert({ commonName: 'windows' })
    const certPath = path.join(dir, 'app.pem')
    const keyPath = path.join(dir, 'app-key.pem')
    await writeFile(certPath, pair.certPem)
    await writeFile(keyPath, pair.keyPem)
    const r = await buildTutkPoPHeaders({ certPath, keyPath, osType: 'windows' })
    assert.equal(r.code, 'POP_EXEC_INFO_REQUIRED')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('mintTutcode：PoP headers are forwarded unchanged; 403 remains a clear mint failure', async () => {
  let seen
  const popHeaders = { 'x-bbl-app-certification-id': 'issuer:serial', 'x-bbl-device-security-sign': 'signature' }
  const fetchImpl = async (url, init) => {
    seen = init.headers
    return { status: 403, async text () { return JSON.stringify({ code: 8 }) } }
  }
  const result = await mintTutcode({ accessToken: TOKEN, serial: 'SN', region: 'cn', popHeaders, fetchImpl })
  assert.equal(result.ok, false)
  assert.equal(seen['x-bbl-app-certification-id'], popHeaders['x-bbl-app-certification-id'])
  assert.equal(seen['x-bbl-device-security-sign'], popHeaders['x-bbl-device-security-sign'])
})

test('mintTutcode：网络错误与超时的文案不含 token', async () => {
  const netErr = new Error('connect ECONNREFUSED ' + TOKEN)
  const r1 = await mintTutcode({ accessToken: TOKEN, serial: 'SN', fetchImpl: async () => { throw netErr } })
  assert.equal(r1.code, 'NETWORK')
  assert.equal(r1.error.includes(TOKEN), false)
  const timeout = Object.assign(new Error('aborted'), { name: 'TimeoutError' })
  const r2 = await mintTutcode({ accessToken: TOKEN, serial: 'SN', fetchImpl: async () => { throw timeout } })
  assert.equal(r2.code, 'TIMEOUT')
})

function fakeChild (behavior) {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stdin = { written: '', write (s) { this.written += s }, end () {} }
  child.kill = () => {}
  behavior(child)
  return child
}
