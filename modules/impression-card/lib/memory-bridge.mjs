// 印象卡片 ↔ Aurabot「人物记忆」的桥接层。
//
// 读：把 memory.personaPerson(qq) 返回的人物小档案、记得的事、聊天梗概、相处经验、
//     说话方式、人物关系和最近聊到的东西整理成一段提示词材料，供冷启动 / 刷新 / 微调参考。
// 写：把当前档案压成一条带「印象卡片」标签的可检索记忆（about = QQ），会出现在
//     面板「人物记忆 → 人物墙 → 这个人 → 记得的事」里，也会进入记忆检索。
//
// 这里只调用 memory 模块的公开导出，不 import Aurabot 内部源码；对缺字段、旧版本导出和
// 脏数据都保持宽容：读不到就当没有，写不进去也不影响卡片本身。

import { formatNum } from './dimensions.mjs'

export const MEMORY_TAG = '印象卡片'
export const MEMORY_SOURCE = 'impression-card'
export const MEMORY_TEXT_LIMIT = 200
export const MEMORY_BLOCK_LIMIT = 4000

const oneLine = (value) => String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim()

const short = (value, max) => {
  const text = oneLine(value)
  const limit = Math.max(1, Number(max) || 1)
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text
}

const validNow = (item, now) => {
  if (!item) return false
  if (item.invalidAt) return false
  const until = Number(item.validUntil)
  return !(Number.isFinite(until) && until > 0 && until <= now)
}

const timeOf = (item) => Number(item && (item.saidAt || item.at)) || 0

/** 人物记忆只认纯数字 QQ；别的平台没有「人物墙」，不硬塞。 */
export function memoryUserId (ref) {
  if (!ref) return ''
  // 人物墙只认 QQ；别的平台就算数字 id 也不硬塞进 QQ 的人物记忆。
  const platform = String(ref.platform || 'qq').trim().toLowerCase()
  if (platform !== 'qq') return ''
  const id = String(ref.userId || '').trim()
  return /^\d+$/.test(id) ? id : ''
}

/** 把一张档案压成一条可检索的记忆（不超过 200 字，和记忆模块的单条上限一致）。 */
export function cardMemoryText (record, ref, opts) {
  if (!record || !ref) return ''
  const o = opts || {}
  const name = short(ref.displayName || ref.userNickname || ref.userId || 'TA', 20) || 'TA'
  const totalLabel = short(o.totalLabel || '好感度', 12) || '好感度'
  const total = Number(record.total)
  const dimensions = Array.isArray(o.dimensions) ? o.dimensions : []
  const scored = dimensions.map((dim) => ({
    label: short(dim && (dim.label || dim.key), 12) || '维度',
    value: Number(record.scores ? record.scores[dim && dim.key] : NaN),
  })).filter((dim) => Number.isFinite(dim.value))
  const top = scored.slice().sort((a, b) => b.value - a.value).slice(0, 3)
  const lowest = scored.slice().sort((a, b) => a.value - b.value)[0]
  const parts = ['印象卡片：对「' + name + '」的' + totalLabel + ' ' + formatNum(Number.isFinite(total) ? total : 0)]
  if (top.length) parts.push('主要维度 ' + top.map((dim) => dim.label + ' ' + formatNum(dim.value)).join('、'))
  if (lowest && lowest.value < 0 && !top.some((dim) => dim.label === lowest.label)) {
    parts.push('最低 ' + lowest.label + ' ' + formatNum(lowest.value))
  }
  const note = oneLine(record.description)
  if (note) parts.push('印象：' + short(note, 80))
  return short(parts.join('；'), MEMORY_TEXT_LIMIT)
}

/** 把 personaPerson() 的结构整理成给模型看的提示词块；没有内容时返回空串。 */
export function formatPersonMemoryBlock (data, opts) {
  const o = opts || {}
  const now = Number.isFinite(Number(o.now)) ? Number(o.now) : Date.now()
  if (!data || typeof data !== 'object') return ''
  const person = data.person && typeof data.person === 'object' ? data.person : {}
  const lines = []
  const profile = oneLine(person.text)
  if (profile) lines.push('【人物小档案】' + short(profile, 600))
  const traits = []
  if (oneLine(person.alias)) traits.push('称呼：' + short(person.alias, 40))
  if (oneLine(person.style)) traits.push('说话方式：' + short(person.style, 100))
  if (oneLine(person.persona)) traits.push('性格：' + short(person.persona, 100))
  if (oneLine(person.handle)) traits.push('怎么相处：' + short(person.handle, 100))
  const tags = Array.isArray(person.tags) ? person.tags.map((tag) => oneLine(tag)).filter(Boolean).slice(0, 8) : []
  if (tags.length) traits.push('标签：' + tags.join('、'))
  if (traits.length) lines.push('【基本印象】' + traits.join('；'))
  const shortTerm = data.shortTerm && oneLine(data.shortTerm.text)
  if (shortTerm) lines.push('【刚才聊到】' + short(shortTerm, 200))
  const chat = data.chat && typeof data.chat === 'object' ? data.chat : null
  if (chat) {
    const chatBits = [oneLine(chat.vibe), oneLine(chat.topics), oneLine(chat.impression)].filter(Boolean)
    if (chatBits.length) lines.push('【这个群的印象】' + short(chatBits.join('；'), 240))
  }
  const notes = (Array.isArray(data.notes) ? data.notes : [])
    // 不把「印象卡片」自己写的那条再喂回去：现有档案已经由 existingBlock 单独给出，避免自我强化。
    .filter((item) => validNow(item, now) && oneLine(item.displayText || item.text) && String(item.source || '') !== MEMORY_SOURCE && !['hearsay', 'guess'].includes(String(item.status || '')))
    .sort((a, b) => timeOf(a) - timeOf(b))
    .slice(-20)
  if (notes.length) {
    lines.push('【关于 TA 记得的事】')
    for (const item of notes) lines.push('- ' + short(item.displayText || item.text, 180))
  }
  const gists = (Array.isArray(data.gists) ? data.gists : [])
    .filter((item) => validNow(item, now) && oneLine(item.text))
    .sort((a, b) => timeOf(a) - timeOf(b))
    .slice(-8)
  if (gists.length) {
    lines.push('【聊天梗概 / 长期印象】')
    for (const item of gists) lines.push('- ' + short(item.text, 180))
  }
  const insights = (Array.isArray(data.insights) ? data.insights : [])
    .map((item) => oneLine(typeof item === 'string' ? item : item && item.text))
    .filter(Boolean)
    .slice(0, 8)
  if (insights.length) lines.push('【相处经验】' + insights.join('；'))
  const styles = (Array.isArray(data.styles) ? data.styles : []).map((item) => oneLine(item)).filter(Boolean).slice(0, 6)
  if (styles.length) lines.push('【说话习惯】' + styles.join('；'))
  const relations = (Array.isArray(data.relations) ? data.relations : [])
    .map((item) => oneLine(item && (item.text || item.summary)))
    .filter(Boolean)
    .slice(0, 6)
  if (relations.length) lines.push('【人物关系】' + relations.join('；'))
  let out = lines.join('\n')
  if (out.length > MEMORY_BLOCK_LIMIT) out = out.slice(0, MEMORY_BLOCK_LIMIT - 1) + '…'
  return out
}

/** 这个群在「群印象」里的条目；不是群聊或没配置就返回 null。 */
function chatImpressionOf (memory, chatId) {
  const id = String(chatId || '')
  if (!/^group:\d+$/.test(id)) return null
  try {
    const list = typeof memory.chats === 'function' ? memory.chats() : []
    return (list || []).find((item) => String(item && item.chatId) === id) || null
  } catch (error) {
    return null
  }
}

/**
 * 读一个人的人物记忆。优先 personaPerson（Aurabot 1.2+ 的人物记忆详情），
 * 老版本没有这个导出时退回 profiles() + list() + insights()/styles()。
 * 返回 null 表示记忆模块不可用，或这个人没有任何可读内容。
 */
export function collectPersonMemory (memory, ref, opts) {
  const o = opts || {}
  const qq = memoryUserId(ref)
  if (!memory || !qq) return null
  const now = Number.isFinite(Number(o.now)) ? Number(o.now) : Date.now()
  let data = null
  try {
    if (typeof memory.personaPerson === 'function') {
      const person = memory.personaPerson(qq)
      if (person && person.person) data = person
    }
  } catch (error) {}
  if (!data) {
    const fallback = {
      person: { qq, name: oneLine(ref.displayName), text: '' },
      notes: [],
      gists: [],
      insights: [],
      styles: [],
      relations: [],
      shortTerm: null,
    }
    try {
      const list = typeof memory.profiles === 'function' ? memory.profiles() : []
      const profile = (list || []).find((item) => String(item && item.qq) === qq)
      if (profile) fallback.person = { ...fallback.person, ...profile }
    } catch (error) {}
    try {
      const list = typeof memory.list === 'function' ? memory.list('') : []
      fallback.notes = (list || []).filter((item) => String(item && item.about) === qq)
    } catch (error) {}
    try {
      fallback.gists = typeof memory.gists === 'function' ? memory.gists({ about: qq }) : []
    } catch (error) {}
    try {
      const list = typeof memory.insights === 'function' ? memory.insights() : []
      const item = (list || []).find((entry) => String(entry && entry.key) === 'qq:' + qq)
      fallback.insights = item && Array.isArray(item.list) ? item.list : []
    } catch (error) {}
    try {
      const styles = typeof memory.styles === 'function' ? memory.styles() : {}
      const list = styles && styles['qq:' + qq]
      fallback.styles = Array.isArray(list) ? list : []
    } catch (error) {}
    const hasAnything = Boolean(oneLine(fallback.person.text) || oneLine(fallback.person.alias) || oneLine(fallback.person.persona) || oneLine(fallback.person.handle))
      || fallback.notes.length > 0 || fallback.insights.length > 0 || fallback.styles.length > 0
    if (!hasAnything) return null
    data = fallback
  }
  if (o.chatId) data = { ...data, chat: chatImpressionOf(memory, o.chatId) }
  return data
}

/** 读方向入口：直接得到可以塞进提示词的文本块。 */
export function personMemoryBlock (memory, ref, opts) {
  const data = collectPersonMemory(memory, ref, opts)
  if (!data) return ''
  return formatPersonMemoryBlock(data, opts)
}

/** 找到这个人的「印象卡片」记忆条目（旧档案丢了 memoryId 时用来认领，避免重复堆）。 */
export function findCardMemory (memory, ref, opts) {
  const qq = memoryUserId(ref)
  if (!memory || !qq || typeof memory.list !== 'function') return null
  const o = opts || {}
  const now = Number.isFinite(Number(o.now)) ? Number(o.now) : Date.now()
  try {
    const items = memory.list('') || []
    return items.find((item) => String(item && item.about) === qq && Array.isArray(item.tags) && item.tags.includes(MEMORY_TAG) && validNow(item, now)) || null
  } catch (error) {
    return null
  }
}

/**
 * 写方向入口：把当前档案同步成一条人物记忆。
 * - 已有条目且文本没变：什么都不做；
 * - 文本变了：先删旧条目再写新条目（不调用 update，避免记忆模块把人物小档案标脏重建）；
 * - 档案缺 memoryId（旧数据 / 记忆库重建）：按 about + 标签认领旧条目。
 * 会就地补 record.memoryId / memoryText / memorySyncedAt，调用方随后照常 upsert 落盘。
 */
export function syncCardMemory (memory, ref, record, opts) {
  const qq = memoryUserId(ref)
  if (!memory || typeof memory.add !== 'function') return { ok: false, skipped: 'memory-unavailable' }
  if (!qq || !record) return { ok: false, skipped: 'not-a-person' }
  const o = opts || {}
  const text = cardMemoryText(record, ref, o)
  if (!text) return { ok: false, skipped: 'empty' }
  const existingId = String(record.memoryId || '')
  if (existingId && oneLine(record.memoryText) === text) return { ok: true, id: existingId, unchanged: true }
  const old = existingId ? { id: existingId } : findCardMemory(memory, ref, o)
  if (old && old.id) {
    try { if (typeof memory.remove === 'function') memory.remove(old.id) } catch (error) {}
  }
  let added = null
  try {
    added = memory.add({
      text,
      about: qq,
      aboutName: oneLine(ref.displayName || ref.userNickname) || qq,
      tags: [MEMORY_TAG, '印象'],
      importance: Number.isFinite(Number(o.importance)) ? Number(o.importance) : 0.65,
      source: MEMORY_SOURCE,
      chatId: String(o.chatId || ''),
    })
  } catch (error) {
    return { ok: false, message: error && error.message ? error.message : String(error) }
  }
  if (!added || added.ok === false) return { ok: false, message: (added && added.message) || '写入人物记忆失败' }
  const id = String(added.id || added.updated || '')
  record.memoryId = id
  record.memoryText = text
  record.memorySyncedAt = Date.now()
  return { ok: true, id, created: !old }
}

/** 删除档案时把对应的人物记忆条目一起收掉（只删自己写过的那条）。 */
export function forgetCardMemory (memory, ref, record, opts) {
  if (!memory || typeof memory.remove !== 'function') return false
  const id = String((record && record.memoryId) || '')
  const target = id || (findCardMemory(memory, ref, opts) || {}).id
  if (!target) return false
  try {
    const out = memory.remove(target)
    return Boolean(out && out.ok !== false)
  } catch (error) {
    return false
  }
}
