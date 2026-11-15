// memory-bridge.mjs 的单元测试：读格式、写同步、旧版本降级。
// 全部是纯函数 + 假 memory 对象，不碰 Aurabot 源码、不联网。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MEMORY_BLOCK_LIMIT,
  MEMORY_TAG,
  MEMORY_TEXT_LIMIT,
  cardMemoryText,
  collectPersonMemory,
  findCardMemory,
  forgetCardMemory,
  formatPersonMemoryBlock,
  memoryUserId,
  personMemoryBlock,
  syncCardMemory,
} from '../lib/memory-bridge.mjs'

const REF = { userId: '10001', displayName: '小明', userNickname: '明明' }
const DIMS = [
  { key: 'familiarity', label: '熟悉' },
  { key: 'trust', label: '信赖' },
  { key: 'chaos', label: '混沌' },
]

function fakeMemory (opts) {
  const o = opts || {}
  const items = o.items ? o.items.map((item) => ({ ...item })) : []
  const calls = []
  const memory = {
    items,
    calls,
    add (args) {
      calls.push({ op: 'add', args })
      const item = { id: 'mem-' + (items.length + 1), tags: [], ...args }
      items.push(item)
      return { ok: true, id: item.id, message: '✓' }
    },
    remove (id) {
      calls.push({ op: 'remove', id })
      const index = items.findIndex((item) => item.id === id)
      if (index < 0) return { ok: false, message: '没有这条' }
      items.splice(index, 1)
      return { ok: true }
    },
    list () { return items.slice() },
    personaPerson () { return o.persona || null },
    profiles () { return o.profiles || [] },
    insights () { return o.insights || [] },
    styles () { return o.styles || {} },
    chats () { return o.chats || [] },
    update (id, patch) { calls.push({ op: 'update', id, patch }); return { ok: true } },
  }
  return memory
}

test('memoryUserId 只认纯数字 QQ', () => {
  assert.equal(memoryUserId({ userId: '10001' }), '10001')
  assert.equal(memoryUserId({ userId: 12345 }), '12345')
  assert.equal(memoryUserId({ userId: 'qq:10001' }), '')
  assert.equal(memoryUserId({ userId: 'abc' }), '')
  assert.equal(memoryUserId({ platform: 'wx', userId: '10001' }), '')
  assert.equal(memoryUserId({ platform: 'qq', userId: '10001' }), '10001')
  assert.equal(memoryUserId(null), '')
})

test('cardMemoryText 概括好感度、主要维度和笔记，不超过 200 字', () => {
  const record = { total: 7, scores: { familiarity: 8, trust: 6, chaos: -1 }, description: '一个测试印象\n第二行' }
  const text = cardMemoryText(record, REF, { totalLabel: '好感度', dimensions: DIMS })
  assert.match(text, /印象卡片/)
  assert.match(text, /「小明」/)
  assert.match(text, /好感度 7/)
  assert.match(text, /熟悉 8/)
  assert.match(text, /混沌 -1/)
  assert.match(text, /印象：一个测试印象 第二行/)
  assert.ok(text.length <= MEMORY_TEXT_LIMIT)
  assert.equal(cardMemoryText(record, REF, { dimensions: [] }).length <= MEMORY_TEXT_LIMIT, true)
})

test('cardMemoryText 对缺字段和超长笔记保持稳定', () => {
  const text = cardMemoryText({ total: 'x', scores: {}, description: '长'.repeat(300) }, { userId: '1', displayName: '' }, { dimensions: DIMS })
  assert.match(text, /「1」/)
  assert.match(text, /好感度 0/)
  assert.ok(text.length <= MEMORY_TEXT_LIMIT)
  assert.equal(cardMemoryText(null, REF), '')
})

test('formatPersonMemoryBlock 汇总人物小档案、标签、事实、梗概、经验与关系', () => {
  const now = Date.now()
  const block = formatPersonMemoryBlock({
    person: { qq: '10001', text: '旧档案', alias: '阿明', style: '话很短', persona: '安静', handle: '慢慢聊', tags: ['喜欢', '画画'] },
    shortTerm: { text: '刚才在聊画画' },
    notes: [
      { id: 'n1', text: '阿明喜欢画画', saidAt: 1, at: 1 },
      { id: 'n2', text: '这条已经过时', invalidAt: 1, at: 2 },
      { id: 'n3', text: '阿明周末去爬山', saidAt: 3, at: 3 },
      { id: 'n4', text: '印象卡片：对阿明的旧总结', source: 'impression-card', at: 4 },
      { id: 'n5', text: '听说阿明讨厌猫', status: 'hearsay', at: 5 },
    ],
    gists: [{ id: 'g1', text: '我记得阿明喜欢画画', at: 1 }],
    insights: [{ id: 'i1', text: '先聊画再聊别的' }],
    styles: ['消息很短'],
    relations: [{ id: 'r1', text: '阿明是阿花的朋友' }],
    chat: { vibe: '热闹', topics: '画画', impression: '很友好' },
  }, { now })
  assert.match(block, /【人物小档案】旧档案/)
  assert.match(block, /称呼：阿明/)
  assert.match(block, /标签：喜欢、画画/)
  assert.match(block, /【刚才聊到】刚才在聊画画/)
  assert.match(block, /【关于 TA 记得的事】/)
  assert.match(block, /阿明喜欢画画/)
  assert.match(block, /阿明周末去爬山/)
  assert.doesNotMatch(block, /这条已经过时/)
  assert.doesNotMatch(block, /印象卡片：对阿明的旧总结/, '不再把印象卡片自己写的条目喂回提示词')
  assert.doesNotMatch(block, /听说阿明讨厌猫/, '听说 / 猜测的条目不当作事实喂给模型')
  assert.match(block, /【聊天梗概 \/ 长期印象】/)
  assert.match(block, /【相处经验】先聊画再聊别的/)
  assert.match(block, /【说话习惯】消息很短/)
  assert.match(block, /【人物关系】阿明是阿花的朋友/)
  assert.match(block, /【这个群的印象】热闹；画画；很友好/)
})

test('formatPersonMemoryBlock 总长度有上限，空数据返回空串', () => {
  const notes = []
  for (let i = 0; i < 80; i++) notes.push({ id: 'n' + i, text: '很长的记忆'.repeat(30) + i, at: i })
  const block = formatPersonMemoryBlock({ person: { text: '档案' }, notes }, {})
  assert.ok(block.length <= MEMORY_BLOCK_LIMIT)
  assert.equal(formatPersonMemoryBlock(null), '')
  assert.equal(formatPersonMemoryBlock({}), '')
})

test('collectPersonMemory 优先 personaPerson，旧版本退回 profiles + list', () => {
  const persona = { person: { qq: '10001', text: '人物墙档案' }, notes: [{ id: 'n1', text: '一条事实' }], gists: [], insights: [], styles: [], relations: [] }
  const memory = fakeMemory({ persona })
  const data = collectPersonMemory(memory, REF, {})
  assert.equal(data.person.text, '人物墙档案')
  assert.equal(data.notes[0].text, '一条事实')

  const legacy = {
    profiles: () => [{ qq: '10001', text: '旧版小档案' }],
    list: () => [{ id: 'n1', about: '10001', text: '旧版事实' }],
    insights: () => [{ key: 'qq:10001', list: [{ text: '旧版经验' }] }],
    styles: () => ({ 'qq:10001': ['短句'] }),
  }
  const old = collectPersonMemory(legacy, REF, {})
  assert.equal(old.person.text, '旧版小档案')
  assert.equal(old.notes.length, 1)
  assert.equal(old.insights[0].text, '旧版经验')
  assert.deepEqual(old.styles, ['短句'])
  assert.equal(collectPersonMemory(null, REF, {}), null)
  assert.equal(collectPersonMemory({}, { userId: 'x' }, {}), null)
})

test('personMemoryBlock 生成读提示词；群聊会带上群印象', () => {
  const memory = fakeMemory({
    persona: { person: { qq: '10001', text: '档案' }, notes: [], gists: [], insights: [], styles: [], relations: [] },
    chats: [{ chatId: 'group:777', vibe: '热闹', topics: '画画', impression: '友好' }],
  })
  const block = personMemoryBlock(memory, REF, { chatId: 'group:777' })
  assert.match(block, /【人物小档案】档案/)
  assert.match(block, /【这个群的印象】/)
})

test('syncCardMemory 新增、去重、变化时删旧写新', () => {
  const memory = fakeMemory()
  const record = { total: 7, scores: { familiarity: 8 }, description: '第一版印象' }
  const first = syncCardMemory(memory, REF, record, { dimensions: DIMS })
  assert.equal(first.ok, true)
  assert.ok(record.memoryId)
  assert.equal(memory.items.length, 1)
  const item = memory.items[0]
  assert.equal(item.about, '10001')
  assert.equal(item.aboutName, '小明')
  assert.ok(item.tags.includes(MEMORY_TAG))
  assert.equal(item.source, 'impression-card')
  assert.match(item.text, /好感度 7/)

  const again = syncCardMemory(memory, REF, record, { dimensions: DIMS })
  assert.equal(again.unchanged, true)
  assert.equal(memory.items.length, 1)
  assert.equal(memory.calls.filter((call) => call.op === 'remove').length, 0)

  record.total = 9
  record.description = '第二版印象'
  const changed = syncCardMemory(memory, REF, record, { dimensions: DIMS })
  assert.equal(changed.ok, true)
  assert.equal(memory.items.length, 1)
  assert.equal(memory.calls.filter((call) => call.op === 'remove').length, 1)
  assert.match(memory.items[0].text, /好感度 9/)
  assert.match(memory.items[0].text, /第二版印象/)
})

test('syncCardMemory 会认领旧条目，不会重复堆', () => {
  const memory = fakeMemory({ items: [{ id: 'old-card', about: '10001', tags: [MEMORY_TAG], text: '旧的印象卡片', at: 1 }] })
  const record = { total: 3, scores: {}, description: '' }
  const out = syncCardMemory(memory, REF, record, { dimensions: DIMS })
  assert.equal(out.ok, true)
  assert.equal(memory.items.length, 1)
  assert.notEqual(memory.items[0].id, 'old-card')
  assert.equal(out.id, memory.items[0].id)
})

test('syncCardMemory 对没有记忆模块、非 QQ、写入失败都安静返回', () => {
  const record = { total: 1, scores: {} }
  assert.equal(syncCardMemory(null, REF, record).skipped, 'memory-unavailable')
  assert.equal(syncCardMemory(fakeMemory(), { userId: 'abc' }, record).skipped, 'not-a-person')
  const failing = { add: () => ({ ok: false, message: '满了' }) }
  const out = syncCardMemory(failing, REF, record)
  assert.equal(out.ok, false)
  assert.equal(out.message, '满了')
})

test('findCardMemory / forgetCardMemory 只动「印象卡片」条目', () => {
  const memory = fakeMemory({ items: [
    { id: 'card', about: '10001', tags: [MEMORY_TAG], text: '卡片', at: 1 },
    { id: 'other', about: '10001', tags: ['别的'], text: '普通记忆', at: 1 },
  ] })
  const found = findCardMemory(memory, REF, {})
  assert.equal(found.id, 'card')
  const record = { memoryId: '' }
  assert.equal(forgetCardMemory(memory, REF, record, {}), true)
  assert.deepEqual(memory.items.map((item) => item.id), ['other'])
  assert.equal(forgetCardMemory(memory, REF, { memoryId: 'gone' }, {}), false)
})
