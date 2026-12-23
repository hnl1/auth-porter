const PAYLOAD_MAGIC = '__auth_porter__'
const PAYLOAD_VERSION = 1

const LEGACY_PAYLOAD_KEY = 'authPorterPayload'
const STORAGE_RECORDS_KEY = 'authPorterRecords'
const STORAGE_SETTINGS_KEY = 'authPorterSettings'
const MAX_RECORDS = 30

const DEFAULT_CONFIG_ENTRY = {
  keys: ['token', 'user'],
  redirectHash: '#/',
  labelPaths: [],
}

// 零配置兜底时扫描的通用字段名，不绑定任何特定站点的私有字段
const GENERIC_LABEL_FIELDS = ['username', 'name', 'nickname', 'displayName', 'email', 'phone', 'sub', 'uid', 'id']
const GENERIC_IDENTITY_FIELDS = ['uid', 'id', 'sub', 'email', 'phone', 'username']
const GENERIC_JWT_LABEL_FIELDS = ['preferred_username', 'name', 'email', 'sub', 'uid']
const GENERIC_JWT_IDENTITY_FIELDS = ['sub', 'uid', 'id', 'email']

const els = {
  currentOrigin: document.getElementById('current-origin'),
  pageDot: document.getElementById('page-dot'),
  originText: document.getElementById('origin-text'),
  pageDetectText: document.getElementById('page-detect-text'),
  configScopeBadge: document.getElementById('config-scope-badge'),
  btnExtract: document.getElementById('btn-extract'),
  btnClearPage: document.getElementById('btn-clear-page'),
  btnCopyExtractData: document.getElementById('btn-copy-extract-data'),
  btnCopyExtractApply: document.getElementById('btn-copy-extract-apply'),
  statusBar: document.getElementById('status-bar'),
  clipboardBadge: document.getElementById('clipboard-badge'),
  clipboardEmpty: document.getElementById('clipboard-empty'),
  clipboardPreview: document.getElementById('clipboard-preview'),
  clipAccount: document.getElementById('clip-account'),
  clipExpiry: document.getElementById('clip-expiry'),
  clipTime: document.getElementById('clip-time'),
  clipSub: document.getElementById('clip-sub'),
  btnClipSave: document.getElementById('btn-clip-save'),
  btnClipApply: document.getElementById('btn-clip-apply'),
  recordsCount: document.getElementById('records-count'),
  recordsEmpty: document.getElementById('records-empty'),
  recordsList: document.getElementById('records-list'),
  scopeSite: document.getElementById('scope-site'),
  scopeDefault: document.getElementById('scope-default'),
  settingsScopeHint: document.getElementById('settings-scope-hint'),
  inputKeys: document.getElementById('input-keys'),
  inputRedirect: document.getElementById('input-redirect'),
  inputLabelPaths: document.getElementById('input-label-paths'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  btnResetSite: document.getElementById('btn-reset-site'),
  customOriginsWrap: document.getElementById('custom-origins-wrap'),
  customOriginsList: document.getElementById('custom-origins-list'),
  inputManualImport: document.getElementById('input-manual-import'),
  btnManualImport: document.getElementById('btn-manual-import'),
  btnClearAll: document.getElementById('btn-clear-all'),
}

let activeTab = null
let activeOrigin = ''
let pagePresentKeys = []
let clipboardRecord = null
let editingRecordId = null
let settingsScope = 'site' // 'site' | 'default'
let settingsStore = {
  defaults: { ...DEFAULT_CONFIG_ENTRY },
  byOrigin: {},
}
let savedRecords = []

function showStatus(message, type = 'success') {
  els.statusBar.textContent = message
  els.statusBar.className = `status ${type}`
}

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function parseListInput(raw) {
  const list = raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  return [...new Set(list)]
}

function normalizeConfigEntry(raw, fallback = DEFAULT_CONFIG_ENTRY) {
  if (!raw || typeof raw !== 'object') {
    return {
      keys: [...fallback.keys],
      redirectHash: fallback.redirectHash,
      labelPaths: [...(fallback.labelPaths || [])],
    }
  }
  const keys = Array.isArray(raw.keys) && raw.keys.length > 0
    ? [...new Set(raw.keys.map((k) => String(k).trim()).filter(Boolean))]
    : [...fallback.keys]
  const redirectHash = typeof raw.redirectHash === 'string' ? raw.redirectHash.trim() : fallback.redirectHash
  const labelPaths = Array.isArray(raw.labelPaths)
    ? [...new Set(raw.labelPaths.map((p) => String(p).trim()).filter(Boolean))]
    : [...(fallback.labelPaths || [])]
  return {
    keys: keys.length > 0 ? keys : [...fallback.keys],
    redirectHash,
    labelPaths,
  }
}

function normalizeItems(rawItems) {
  if (!rawItems || typeof rawItems !== 'object' || Array.isArray(rawItems)) return null
  const items = {}
  for (const [k, v] of Object.entries(rawItems)) {
    if (typeof k !== 'string' || !k.trim() || v === null || v === undefined) continue
    items[k] = typeof v === 'string' ? v : JSON.stringify(v)
  }
  return Object.keys(items).length > 0 ? items : null
}

function isValidPayload(data) {
  return (
    data &&
    typeof data === 'object' &&
    data[PAYLOAD_MAGIC] === PAYLOAD_VERSION &&
    normalizeItems(data.items) !== null
  )
}

function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return null
  const items = normalizeItems(raw.items)
  if (!items) return null
  const origin = typeof raw.origin === 'string' && raw.origin.trim() ? raw.origin.trim() : 'unknown'
  const extractedAt = Number(raw.extractedAt) || Date.now()
  const note = typeof raw.note === 'string' ? raw.note.trim() : ''
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : generateId(),
    origin,
    extractedAt,
    items,
    ...(note ? { note } : {}),
  }
}

function toTransportPayload(record) {
  return {
    [PAYLOAD_MAGIC]: PAYLOAD_VERSION,
    origin: record.origin,
    extractedAt: record.extractedAt,
    items: record.items,
  }
}

function tryParseJsonObject(str) {
  if (typeof str !== 'string') return null
  const trimmed = str.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null
  try {
    const parsed = JSON.parse(trimmed)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function decodeJwtPayload(str) {
  if (typeof str !== 'string') return null
  const trimmed = str.trim()
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed)) return null
  try {
    const seg = trimmed.split('.')[1]
    const base64 = seg.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const bin = atob(padded)
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    const text = new TextDecoder().decode(bytes)
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function readScalar(val) {
  if (typeof val === 'string') {
    const s = val.trim()
    return s || ''
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val)
  }
  return ''
}

function resolvePathInItems(items, path) {
  const parts = path.split('.').map((s) => s.trim()).filter(Boolean)
  if (parts.length === 0) return ''

  const [topKey, ...rest] = parts
  if (!Object.prototype.hasOwnProperty.call(items, topKey)) return ''
  let current = items[topKey]

  if (rest.length === 0) {
    const scalar = readScalar(current)
    return scalar.length > 40 ? `${scalar.slice(0, 12)}…${scalar.slice(-6)}` : scalar
  }

  let obj = tryParseJsonObject(current) || decodeJwtPayload(current)
  if (!obj) return ''

  for (let i = 0; i < rest.length; i++) {
    if (!obj || typeof obj !== 'object') return ''
    obj = obj[rest[i]]
    if (typeof obj === 'string' && i < rest.length - 1) {
      obj = tryParseJsonObject(obj) || decodeJwtPayload(obj)
    }
  }
  return readScalar(obj)
}

function pickFirstField(obj, fields) {
  if (!obj || typeof obj !== 'object') return ''
  for (const field of fields) {
    const val = readScalar(obj[field])
    if (val) return val
  }
  return ''
}

function collectDecodedSources(items) {
  const jsonObjects = []
  const jwtPayloads = []
  for (const val of Object.values(items)) {
    const obj = tryParseJsonObject(val)
    if (obj) {
      jsonObjects.push(obj)
      for (const nested of Object.values(obj)) {
        const jwt = decodeJwtPayload(nested)
        if (jwt) jwtPayloads.push(jwt)
      }
      continue
    }
    const jwt = decodeJwtPayload(val)
    if (jwt) jwtPayloads.push(jwt)
  }
  return { jsonObjects, jwtPayloads }
}

function resolveAutoLabel(record) {
  const cfg = getEffectiveConfig(record.origin)
  if (cfg.labelPaths.length > 0) {
    const parts = []
    for (const p of cfg.labelPaths) {
      const val = resolvePathInItems(record.items, p)
      if (val && !parts.includes(val)) parts.push(val)
    }
    if (parts.length > 0) return parts.join(' · ')
  }

  const { jsonObjects, jwtPayloads } = collectDecodedSources(record.items)
  for (const obj of jsonObjects) {
    const found = pickFirstField(obj, GENERIC_LABEL_FIELDS)
    if (found) return found
  }
  for (const payload of jwtPayloads) {
    const found = pickFirstField(payload, GENERIC_JWT_LABEL_FIELDS)
    if (found) return found
  }

  const [firstKey, firstVal] = Object.entries(record.items)[0] || []
  if (firstKey && typeof firstVal === 'string') {
    const masked = firstVal.length > 14 ? `${firstVal.slice(0, 6)}…${firstVal.slice(-4)}` : firstVal
    return `${firstKey}: ${masked}`
  }
  return '已提取凭证'
}

function resolveRecordLabel(record) {
  if (record.note && record.note.trim()) return record.note.trim()
  return resolveAutoLabel(record)
}

function resolveRecordIdentity(record) {
  const cfg = getEffectiveConfig(record.origin)
  if (cfg.labelPaths.length > 0) {
    const parts = cfg.labelPaths.map((p) => resolvePathInItems(record.items, p)).filter(Boolean)
    if (parts.length > 0) return `paths:${parts.join('|')}`
  }

  const { jsonObjects, jwtPayloads } = collectDecodedSources(record.items)
  for (const obj of jsonObjects) {
    const id = pickFirstField(obj, GENERIC_IDENTITY_FIELDS)
    if (id) return `json:${id}`
  }
  for (const payload of jwtPayloads) {
    const id = pickFirstField(payload, GENERIC_JWT_IDENTITY_FIELDS)
    if (id) return `jwt:${id}`
  }
  return ''
}

function extractJwtExpiryMs(items) {
  const { jwtPayloads } = collectDecodedSources(items)
  let earliest = null
  for (const payload of jwtPayloads) {
    const rawExp = payload.exp
    if (typeof rawExp !== 'number' || !Number.isFinite(rawExp) || rawExp <= 0) continue
    const expMs = rawExp < 1e12 ? rawExp * 1000 : rawExp
    if (earliest === null || expMs < earliest) {
      earliest = expMs
    }
  }
  return earliest
}

function formatFullDateTime(ts) {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`
}

function formatExpiryInfo(expMs) {
  if (expMs === null) return null
  const diff = expMs - Date.now()
  const exact = formatFullDateTime(expMs)
  if (diff <= 0) {
    return { text: '已过期', state: 'expired', title: `已过期于 ${exact}` }
  }
  if (diff < 60_000) {
    return { text: '即将过期', state: 'soon', title: `有效期至 ${exact}` }
  }
  if (diff < 3_600_000) {
    return { text: `剩 ${Math.ceil(diff / 60_000)} 分钟`, state: 'soon', title: `有效期至 ${exact}` }
  }
  if (diff < 86_400_000) {
    const hours = Math.floor(diff / 3_600_000)
    return { text: `剩 ${hours} 小时`, state: hours < 6 ? 'soon' : 'normal', title: `有效期至 ${exact}` }
  }
  const days = Math.floor(diff / 86_400_000)
  return { text: `剩 ${days} 天`, state: 'normal', title: `有效期至 ${exact}` }
}

function formatOrigin(origin) {
  if (!origin || origin === 'unknown' || origin === 'manual-import') return '手动导入'
  return origin.replace(/^https?:\/\//, '')
}

function formatTime(ts) {
  if (!ts) return '--'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '--'
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) {
    return d.toLocaleTimeString('zh-CN', { hour12: false })
  }
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function itemsEqual(a, b) {
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k])
}

// 生成可直接粘贴到 Electron / 浏览器 DevTools Console 的应用命令
function buildInjectCommand(items, redirectHash) {
  const serialized = JSON.stringify(items)
  const redirectStmt = redirectHash
    ? `if (location.hash !== ${JSON.stringify(redirectHash)}) location.hash = ${JSON.stringify(redirectHash)}; `
    : ''
  return `(() => { const d = ${serialized}; for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v); ${redirectStmt}setTimeout(() => location.reload(), 30); })()`
}

// 提取命令 1：从客户端 localStorage 提取登录态 JSON 写入剪贴板（供插件保存/应用）
function buildExtractDataCommand(keys) {
  const keysJson = JSON.stringify(keys)
  return `(() => { const keys = ${keysJson}; const items = Object.fromEntries(keys.map(k => [k, localStorage.getItem(k)]).filter(([, v]) => v !== null)); if (!Object.keys(items).length) { console.warn('[Auth Porter] 未找到任何字段:', keys.join(', ')); return; } const origin = location.origin && location.origin !== 'null' ? location.origin : 'desktop-client'; const payload = JSON.stringify({ ${PAYLOAD_MAGIC}: ${PAYLOAD_VERSION}, origin, extractedAt: Date.now(), items }); if (typeof copy === 'function') { copy(payload); console.log('[Auth Porter] 已复制登录态到剪贴板，字段:', Object.keys(items).join(', ')); } else { console.log(payload); } })()`
}

// 提取命令 2：从客户端 localStorage 提取登录态并直接组织成应用命令写入剪贴板
function buildExtractApplyCommand(keys, redirectHash) {
  const keysJson = JSON.stringify(keys)
  const redirectStmt = redirectHash
    ? `if (location.hash !== ${JSON.stringify(redirectHash)}) location.hash = ${JSON.stringify(redirectHash)}; `
    : ''
  const redirectStmtJson = JSON.stringify(redirectStmt)
  return `(() => { const keys = ${keysJson}; const items = Object.fromEntries(keys.map(k => [k, localStorage.getItem(k)]).filter(([, v]) => v !== null)); if (!Object.keys(items).length) { console.warn('[Auth Porter] 未找到任何字段:', keys.join(', ')); return; } const cmd = '(() => { const d = ' + JSON.stringify(items) + '; for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v); ' + ${redirectStmtJson} + 'setTimeout(() => location.reload(), 30); })()'; if (typeof copy === 'function') { copy(cmd); console.log('[Auth Porter] 已复制应用命令到剪贴板，字段:', Object.keys(items).join(', ')); } else { console.log(cmd); } })()`
}

async function loadSettings() {
  const res = await chrome.storage.local.get(STORAGE_SETTINGS_KEY)
  const saved = res[STORAGE_SETTINGS_KEY]

  if (!saved || typeof saved !== 'object') {
    settingsStore = {
      defaults: { ...DEFAULT_CONFIG_ENTRY },
      byOrigin: {},
    }
    return settingsStore
  }

  // 兼容旧版平铺设置结构 { keys, redirectHash }
  if (!saved.defaults && (Array.isArray(saved.keys) || typeof saved.redirectHash === 'string')) {
    settingsStore = {
      defaults: normalizeConfigEntry(saved, DEFAULT_CONFIG_ENTRY),
      byOrigin: {},
    }
    await persistSettings()
    return settingsStore
  }

  const defaults = normalizeConfigEntry(saved.defaults, DEFAULT_CONFIG_ENTRY)
  const byOrigin = {}
  if (saved.byOrigin && typeof saved.byOrigin === 'object') {
    for (const [origin, cfg] of Object.entries(saved.byOrigin)) {
      if (origin && cfg && typeof cfg === 'object') {
        byOrigin[origin] = normalizeConfigEntry(cfg, defaults)
      }
    }
  }
  settingsStore = { defaults, byOrigin }
  return settingsStore
}

async function persistSettings() {
  await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: settingsStore })
}

function getEffectiveConfig(origin) {
  if (origin && Object.prototype.hasOwnProperty.call(settingsStore.byOrigin, origin)) {
    return { ...settingsStore.byOrigin[origin], isCustom: true }
  }
  return { ...settingsStore.defaults, isCustom: false }
}

async function loadRecords() {
  const res = await chrome.storage.local.get([STORAGE_RECORDS_KEY, LEGACY_PAYLOAD_KEY])
  let records = Array.isArray(res[STORAGE_RECORDS_KEY])
    ? res[STORAGE_RECORDS_KEY].map(normalizeRecord).filter(Boolean)
    : []

  const legacy = res[LEGACY_PAYLOAD_KEY]
  if (records.length === 0 && isValidPayload(legacy)) {
    const migrated = normalizeRecord(legacy)
    if (migrated) {
      records = [migrated]
      await chrome.storage.local.set({ [STORAGE_RECORDS_KEY]: records })
      await chrome.storage.local.remove(LEGACY_PAYLOAD_KEY)
    }
  }

  savedRecords = records.sort((a, b) => (b.extractedAt || 0) - (a.extractedAt || 0))
  return savedRecords
}

async function persistRecords() {
  await chrome.storage.local.set({ [STORAGE_RECORDS_KEY]: savedRecords })
}

// 同一账号+同来源或完全相同内容时更新并置顶，并保留用户手动设置的备注名
async function upsertRecord(raw) {
  const incoming = normalizeRecord(raw)
  if (!incoming) throw new Error('登录态数据无效')

  const incomingIdentity = resolveRecordIdentity(incoming)
  const existingIdx = savedRecords.findIndex((r) => {
    if (r.origin === incoming.origin && itemsEqual(r.items, incoming.items)) return true
    if (incomingIdentity && r.origin === incoming.origin) {
      return resolveRecordIdentity(r) === incomingIdentity
    }
    return false
  })

  let updated = false
  if (existingIdx >= 0) {
    const prev = savedRecords[existingIdx]
    incoming.id = prev.id
    if (!incoming.note && prev.note) {
      incoming.note = prev.note
    }
    savedRecords.splice(existingIdx, 1)
    updated = true
  }

  savedRecords.unshift(incoming)
  if (savedRecords.length > MAX_RECORDS) {
    savedRecords = savedRecords.slice(0, MAX_RECORDS)
  }
  await persistRecords()
  return { record: incoming, updated }
}

async function deleteRecord(id) {
  if (editingRecordId === id) editingRecordId = null
  savedRecords = savedRecords.filter((r) => r.id !== id)
  await persistRecords()
}

async function saveRecordNote(id, rawNote) {
  const target = savedRecords.find((r) => r.id === id)
  if (!target) return
  const note = rawNote.trim()
  if (note) {
    target.note = note
  } else {
    delete target.note
  }
  editingRecordId = null
  await persistRecords()
  renderRecordsList()
}

async function readClipboardPayload() {
  try {
    const text = await navigator.clipboard.readText()
    if (!text || !text.includes(PAYLOAD_MAGIC)) return null
    const parsed = JSON.parse(text)
    return isValidPayload(parsed) ? normalizeRecord(parsed) : null
  } catch {
    return null
  }
}

async function writeClipboardText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

async function detectActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab || !tab.id || !tab.url) {
    activeTab = null
    activeOrigin = ''
    return false
  }
  try {
    const url = new URL(tab.url)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      activeTab = null
      activeOrigin = ''
      return false
    }
    activeTab = tab
    activeOrigin = url.origin
    return true
  } catch {
    activeTab = null
    activeOrigin = ''
    return false
  }
}

async function probeCurrentPageAuth() {
  if (!activeTab) {
    pagePresentKeys = []
    renderPageDetection()
    return
  }

  const cfg = getEffectiveConfig(activeOrigin)
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      args: [cfg.keys],
      func: (keys) => keys.filter((k) => localStorage.getItem(k) !== null),
    })
    pagePresentKeys = Array.isArray(result) ? result : []
  } catch {
    pagePresentKeys = []
  }
  renderPageDetection()
}

function renderPageDetection() {
  const available = Boolean(activeTab)
  const hasAuth = available && pagePresentKeys.length > 0

  els.pageDot.classList.toggle('online', hasAuth)
  els.btnExtract.disabled = !hasAuth
  els.btnClearPage.disabled = !hasAuth
  els.btnClipApply.disabled = !available || !clipboardRecord

  if (!available) {
    els.originText.textContent = '不可用页面'
    els.currentOrigin.title = '当前页面不支持访问 localStorage'
    els.pageDetectText.textContent = '当前页面不支持读写 localStorage'
    els.pageDetectText.classList.remove('has-auth')
    els.configScopeBadge.classList.add('hidden')
    els.btnExtract.title = '当前页面不支持访问 localStorage'
    els.btnClearPage.title = '当前页面不支持访问 localStorage'
    return
  }

  const cfg = getEffectiveConfig(activeOrigin)
  els.originText.textContent = formatOrigin(activeOrigin)
  els.currentOrigin.title = activeOrigin
  els.configScopeBadge.classList.remove('hidden')
  els.configScopeBadge.classList.toggle('active', cfg.isCustom)
  els.configScopeBadge.textContent = cfg.isCustom ? '本域名配置' : '默认配置'

  if (hasAuth) {
    els.pageDetectText.textContent = `当前页已检测到：${pagePresentKeys.join(', ')}`
    els.pageDetectText.classList.add('has-auth')
    els.btnExtract.title = `提取 ${pagePresentKeys.join(', ')} 到插件列表`
    els.btnClearPage.title = `仅清除当前页 ${pagePresentKeys.join(', ')} 并刷新，不调用服务端退出登录`
  } else {
    els.pageDetectText.textContent = `当前页未检测到 ${cfg.keys.join(', ')}`
    els.pageDetectText.classList.remove('has-auth')
    els.btnExtract.title = '当前页面未检测到可提取的登录态'
    els.btnClearPage.title = '当前页面没有可清除的登录态'
  }
}

function renderSettingsPanel() {
  const hasSite = Boolean(activeOrigin)
  if (!hasSite && settingsScope === 'site') {
    settingsScope = 'default'
  }
  els.scopeSite.disabled = !hasSite
  els.scopeSite.classList.toggle('active', settingsScope === 'site')
  els.scopeDefault.classList.toggle('active', settingsScope === 'default')

  if (settingsScope === 'site' && activeOrigin) {
    const cfg = getEffectiveConfig(activeOrigin)
    els.inputKeys.value = cfg.keys.join(', ')
    els.inputRedirect.value = cfg.redirectHash
    els.inputLabelPaths.value = cfg.labelPaths.join(', ')
    els.settingsScopeHint.textContent = cfg.isCustom
      ? `正在编辑 ${formatOrigin(activeOrigin)} 的专属配置（仅对该域名生效）`
      : `${formatOrigin(activeOrigin)} 当前继承全局默认；保存后将转为该域名专属配置`
    els.btnSaveSettings.textContent = '保存到当前域名'
    els.btnResetSite.classList.toggle('hidden', !cfg.isCustom)
  } else {
    els.inputKeys.value = settingsStore.defaults.keys.join(', ')
    els.inputRedirect.value = settingsStore.defaults.redirectHash
    els.inputLabelPaths.value = settingsStore.defaults.labelPaths.join(', ')
    els.settingsScopeHint.textContent = '所有未单独配置的域名均继承此默认配置'
    els.btnSaveSettings.textContent = '保存为全局默认'
    els.btnResetSite.classList.add('hidden')
  }

  const customOrigins = Object.keys(settingsStore.byOrigin)
  if (customOrigins.length === 0) {
    els.customOriginsWrap.classList.add('hidden')
    els.customOriginsList.textContent = ''
  } else {
    els.customOriginsWrap.classList.remove('hidden')
    els.customOriginsList.textContent = ''
    for (const origin of customOrigins) {
      const cfg = settingsStore.byOrigin[origin]
      const chip = document.createElement('span')
      chip.className = 'origin-chip'
      chip.title = [
        origin,
        `keys: ${cfg.keys.join(', ')}`,
        `hash: ${cfg.redirectHash || '(无)'}`,
        `展示名路径: ${cfg.labelPaths.join(', ') || '(自动)'}`,
      ].join('\n')

      const label = document.createElement('span')
      label.className = 'origin-chip-label'
      label.textContent = formatOrigin(origin)

      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'origin-chip-del'
      del.textContent = '×'
      del.title = `删除 ${formatOrigin(origin)} 的专属配置`
      del.addEventListener('click', () => handleDeleteOriginConfig(origin))

      chip.append(label, del)
      els.customOriginsList.appendChild(chip)
    }
  }
}

async function injectRecordToActiveTab(record) {
  if (!activeTab) {
    throw new Error('当前页面不支持访问 localStorage')
  }
  const cfg = getEffectiveConfig(activeOrigin)
  await chrome.scripting.executeScript({
    target: { tabId: activeTab.id },
    args: [record.items, cfg.redirectHash],
    func: (items, redirectHash) => {
      for (const [k, v] of Object.entries(items)) {
        localStorage.setItem(k, String(v))
      }
      if (redirectHash && location.hash !== redirectHash) {
        location.hash = redirectHash
      }
      // 延迟一个 tick 再刷新，确保 hash 变更已落到当前 URL
      setTimeout(() => location.reload(), 30)
    },
  })
}

function applyExpiryBadge(el, items) {
  const info = formatExpiryInfo(extractJwtExpiryMs(items))
  if (!info) {
    el.className = 'expiry-badge hidden'
    el.textContent = ''
    el.title = ''
    return
  }
  el.textContent = info.text
  el.title = info.title
  el.className = info.state === 'normal' ? 'expiry-badge' : `expiry-badge ${info.state}`
}

function renderClipboardCard(record) {
  clipboardRecord = record
  const hasClip = Boolean(record)
  els.btnClipSave.disabled = !hasClip
  els.btnClipApply.disabled = !hasClip || !activeTab

  if (!hasClip) {
    els.clipboardBadge.classList.add('hidden')
    els.clipboardEmpty.classList.remove('hidden')
    els.clipboardPreview.classList.add('hidden')
    applyExpiryBadge(els.clipExpiry, {})
    return
  }

  els.clipboardBadge.classList.remove('hidden')
  els.clipboardBadge.classList.add('active')
  els.clipboardEmpty.classList.add('hidden')
  els.clipboardPreview.classList.remove('hidden')

  const account = resolveRecordLabel(record)
  els.clipAccount.textContent = account
  els.clipAccount.title = account
  applyExpiryBadge(els.clipExpiry, record.items)
  els.clipTime.textContent = formatTime(record.extractedAt)

  const sub = `${formatOrigin(record.origin)} · ${Object.keys(record.items).join(', ')}`
  els.clipSub.textContent = sub
  els.clipSub.title = sub
}

function createActionButton(text, className, onClick, disabled = false) {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = className
  btn.textContent = text
  btn.disabled = disabled
  btn.addEventListener('click', onClick)
  return btn
}

function renderRecordsList() {
  els.recordsCount.textContent = String(savedRecords.length)

  if (savedRecords.length === 0) {
    els.recordsEmpty.classList.remove('hidden')
    els.recordsList.classList.add('hidden')
    els.recordsList.textContent = ''
    return
  }

  els.recordsEmpty.classList.add('hidden')
  els.recordsList.classList.remove('hidden')
  els.recordsList.textContent = ''

  const canApply = Boolean(activeTab)
  for (const record of savedRecords) {
    const li = document.createElement('li')
    li.className = 'record-item'

    const summary = document.createElement('div')
    summary.className = 'record-summary'

    const top = document.createElement('div')
    top.className = 'record-top'

    const titleWrap = document.createElement('div')
    titleWrap.className = 'record-title-wrap'

    const label = resolveRecordLabel(record)
    if (editingRecordId === record.id) {
      const input = document.createElement('input')
      input.type = 'text'
      input.className = 'record-rename-input'
      input.value = record.note || ''
      input.placeholder = resolveAutoLabel(record)

      let finished = false
      const commit = () => {
        if (finished) return
        finished = true
        void saveRecordNote(record.id, input.value)
      }
      const cancel = () => {
        if (finished) return
        finished = true
        editingRecordId = null
        renderRecordsList()
      }

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          cancel()
        }
      })
      input.addEventListener('blur', commit)
      titleWrap.appendChild(input)
      queueMicrotask(() => {
        input.focus()
        input.select()
      })
    } else {
      const accountEl = document.createElement('span')
      accountEl.className = 'record-account'
      accountEl.textContent = label
      const autoLabel = resolveAutoLabel(record)
      accountEl.title = record.note && autoLabel !== record.note
        ? `${record.note}（自动识别：${autoLabel}）`
        : label

      const renameBtn = document.createElement('button')
      renameBtn.type = 'button'
      renameBtn.className = 'record-rename-btn'
      renameBtn.textContent = '✎'
      renameBtn.title = '编辑备注名（留空恢复自动识别）'
      renameBtn.addEventListener('click', () => {
        editingRecordId = record.id
        renderRecordsList()
      })

      titleWrap.append(accountEl, renameBtn)
    }

    const metaRight = document.createElement('div')
    metaRight.className = 'record-meta-right'

    const expiryEl = document.createElement('span')
    applyExpiryBadge(expiryEl, record.items)

    const timeEl = document.createElement('span')
    timeEl.className = 'record-time'
    timeEl.textContent = formatTime(record.extractedAt)

    metaRight.append(expiryEl, timeEl)
    top.append(titleWrap, metaRight)

    const subEl = document.createElement('div')
    subEl.className = 'record-sub'
    const subText = `${formatOrigin(record.origin)} · ${Object.keys(record.items).join(', ')}`
    subEl.textContent = subText
    subEl.title = subText

    summary.append(top, subEl)

    const actions = document.createElement('div')
    actions.className = 'record-actions'

    const left = document.createElement('div')
    left.className = 'record-actions-left'

    const btnApply = createActionButton(
      '应用',
      'btn btn-xs btn-accent',
      () => handleApplyRecord(record),
      !canApply,
    )
    const btnCopyData = createActionButton(
      '复制登录态',
      'btn btn-xs btn-ghost',
      () => handleCopyRecord(record, 'json'),
    )
    const btnCopyCmd = createActionButton(
      '复制应用命令',
      'btn btn-xs btn-ghost',
      () => handleCopyRecord(record, 'command'),
    )
    const btnDel = createActionButton(
      '删除',
      'btn btn-xs btn-danger-ghost',
      () => handleDeleteRecord(record.id),
    )

    left.append(btnApply, btnCopyData, btnCopyCmd)
    actions.append(left, btnDel)

    li.append(summary, actions)
    els.recordsList.appendChild(li)
  }
}

async function refreshClipboardPreview() {
  const clipRecord = await readClipboardPayload()
  renderClipboardCard(clipRecord)
  return clipRecord
}

async function handleExtract() {
  if (!activeTab || pagePresentKeys.length === 0) return
  els.btnExtract.disabled = true
  try {
    const cfg = getEffectiveConfig(activeOrigin)
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      args: [cfg.keys],
      func: (keys) => {
        const items = {}
        for (const key of keys) {
          const val = localStorage.getItem(key)
          if (val !== null) {
            items[key] = val
          }
        }
        return items
      },
    })

    if (!result || Object.keys(result).length === 0) {
      await probeCurrentPageAuth()
      showStatus(`当前页面未找到任何字段（${cfg.keys.join(', ')}）`, 'error')
      return
    }

    const { record, updated } = await upsertRecord({
      origin: activeOrigin,
      extractedAt: Date.now(),
      items: result,
    })

    renderRecordsList()

    const actionWord = updated ? '已更新' : '已保存'
    const keyCount = Object.keys(result).length
    showStatus(`${actionWord}到插件列表（${keyCount} 个字段）：${resolveRecordLabel(record)}`, 'success')
  } catch (err) {
    showStatus(err?.message || '提取失败', 'error')
  } finally {
    await probeCurrentPageAuth()
  }
}

// 仅删除当前页面 localStorage 中的登录字段并刷新，不触发服务端 logout，避免让其它端共享的 token 失效
async function handleClearCurrentPage() {
  if (!activeTab || pagePresentKeys.length === 0) return
  els.btnClearPage.disabled = true
  try {
    const cfg = getEffectiveConfig(activeOrigin)
    const [{ result: removedKeys }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      args: [cfg.keys],
      func: (keys) => {
        const removed = []
        for (const key of keys) {
          if (localStorage.getItem(key) !== null) {
            localStorage.removeItem(key)
            removed.push(key)
          }
        }
        if (removed.length > 0) {
          setTimeout(() => location.reload(), 30)
        }
        return removed
      },
    })

    if (!removedKeys || removedKeys.length === 0) {
      await probeCurrentPageAuth()
      showStatus(`当前页面未找到可清除的字段（${cfg.keys.join(', ')}）`, 'error')
      return
    }
    pagePresentKeys = []
    renderPageDetection()
    showStatus(`已清除当前页 ${removedKeys.join(', ')} 并刷新（未影响其它端与插件暂存）`, 'success')
  } catch (err) {
    showStatus(err?.message || '清除失败', 'error')
    await probeCurrentPageAuth()
  }
}

async function handleCopyExtractCommand(kind) {
  const cfg = getEffectiveConfig(activeOrigin)
  const cmd =
    kind === 'apply'
      ? buildExtractApplyCommand(cfg.keys, cfg.redirectHash)
      : buildExtractDataCommand(cfg.keys)
  const ok = await writeClipboardText(cmd)
  if (!ok) {
    showStatus('剪贴板写入失败，请重试', 'error')
    return
  }
  showStatus(
    kind === 'apply'
      ? '已复制提取命令（生成应用命令）：在源端控制台执行后，可直接粘贴到目标控制台回车'
      : '已复制提取命令（生成登录态）：在客户端控制台执行后，回到插件点「仅保存」或「应用」',
    'success',
  )
}

async function handleClipboardSaveOnly() {
  const clipRecord = await refreshClipboardPreview()
  if (!clipRecord) {
    showStatus('剪贴板中没有可识别的 Auth Porter 登录态', 'error')
    return
  }
  const { record, updated } = await upsertRecord(clipRecord)
  renderRecordsList()
  showStatus(
    `${updated ? '已更新' : '已保存'}到插件列表（未应用到当前页）：${resolveRecordLabel(record)}`,
    'success',
  )
}

async function handleClipboardApply() {
  els.btnClipApply.disabled = true
  try {
    const clipRecord = await refreshClipboardPreview()
    if (!clipRecord) {
      showStatus('剪贴板中没有可识别的 Auth Porter 登录态', 'error')
      return
    }
    await injectRecordToActiveTab(clipRecord)
    const cfg = getEffectiveConfig(activeOrigin)
    pagePresentKeys = cfg.keys.filter((k) => Object.prototype.hasOwnProperty.call(clipRecord.items, k))
    renderPageDetection()
    showStatus(
      `已从剪贴板应用 ${resolveRecordLabel(clipRecord)}，正在刷新页面…`,
      'success',
    )
  } catch (err) {
    showStatus(err?.message || '应用失败', 'error')
  } finally {
    els.btnClipApply.disabled = !activeTab || !clipboardRecord
  }
}

async function handleApplyRecord(record) {
  try {
    await injectRecordToActiveTab(record)
    const cfg = getEffectiveConfig(activeOrigin)
    pagePresentKeys = cfg.keys.filter((k) => Object.prototype.hasOwnProperty.call(record.items, k))
    renderPageDetection()
    showStatus(
      `已应用 ${resolveRecordLabel(record)}，正在刷新页面…`,
      'success',
    )
  } catch (err) {
    showStatus(err?.message || '应用失败', 'error')
  }
}

async function handleCopyRecord(record, format) {
  const cfg = getEffectiveConfig(record.origin)
  const text =
    format === 'command'
      ? buildInjectCommand(record.items, cfg.redirectHash)
      : JSON.stringify(toTransportPayload(record))
  const ok = await writeClipboardText(text)
  if (!ok) {
    showStatus('剪贴板写入失败，请重试', 'error')
    return
  }
  await refreshClipboardPreview()
  showStatus(
    format === 'command'
      ? `已复制应用命令：${resolveRecordLabel(record)}`
      : `已复制登录态：${resolveRecordLabel(record)}`,
    'success',
  )
}

async function handleDeleteRecord(id) {
  await deleteRecord(id)
  renderRecordsList()
  showStatus('已删除该条记录', 'success')
}

async function handleManualImport() {
  const rawText = els.inputManualImport.value.trim()
  if (!rawText) {
    showStatus('请先粘贴登录态 JSON', 'error')
    return
  }

  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    showStatus('内容不是合法的 JSON 格式', 'error')
    return
  }

  let candidate
  if (isValidPayload(parsed)) {
    candidate = parsed
  } else {
    const items = normalizeItems(parsed)
    if (!items) {
      showStatus('JSON 中未找到可用的键值对', 'error')
      return
    }
    candidate = {
      origin: 'manual-import',
      extractedAt: Date.now(),
      items,
    }
  }

  const { record, updated } = await upsertRecord(candidate)
  els.inputManualImport.value = ''
  renderRecordsList()
  showStatus(
    `${updated ? '已更新' : '已保存'}到插件列表（未应用）：${resolveRecordLabel(record)}`,
    'success',
  )
}

function handleSwitchSettingsScope(scope) {
  if (scope === 'site' && !activeOrigin) return
  settingsScope = scope
  renderSettingsPanel()
}

async function handleSaveSettings() {
  const keys = parseListInput(els.inputKeys.value)
  if (keys.length === 0) {
    showStatus('请至少填写一个 localStorage key', 'error')
    return
  }
  const redirectHash = els.inputRedirect.value.trim()
  const labelPaths = parseListInput(els.inputLabelPaths.value)

  if (settingsScope === 'site' && activeOrigin) {
    settingsStore.byOrigin[activeOrigin] = { keys, redirectHash, labelPaths }
    await persistSettings()
    renderSettingsPanel()
    renderRecordsList()
    await Promise.all([probeCurrentPageAuth(), refreshClipboardPreview()])
    showStatus(`已保存 ${formatOrigin(activeOrigin)} 的专属配置`, 'success')
  } else {
    settingsStore.defaults = { keys, redirectHash, labelPaths }
    await persistSettings()
    renderSettingsPanel()
    renderRecordsList()
    await Promise.all([probeCurrentPageAuth(), refreshClipboardPreview()])
    showStatus('已保存全局默认配置', 'success')
  }
}

async function handleResetSiteConfig() {
  if (!activeOrigin || !Object.prototype.hasOwnProperty.call(settingsStore.byOrigin, activeOrigin)) return
  delete settingsStore.byOrigin[activeOrigin]
  await persistSettings()
  renderSettingsPanel()
  renderRecordsList()
  await Promise.all([probeCurrentPageAuth(), refreshClipboardPreview()])
  showStatus(`已移除 ${formatOrigin(activeOrigin)} 的专属配置，恢复继承默认`, 'success')
}

async function handleDeleteOriginConfig(origin) {
  if (!Object.prototype.hasOwnProperty.call(settingsStore.byOrigin, origin)) return
  delete settingsStore.byOrigin[origin]
  await persistSettings()
  renderSettingsPanel()
  renderRecordsList()
  if (origin === activeOrigin) {
    await probeCurrentPageAuth()
  }
  showStatus(`已移除 ${formatOrigin(origin)} 的专属配置`, 'success')
}

async function handleClearAll() {
  editingRecordId = null
  savedRecords = []
  await chrome.storage.local.remove([STORAGE_RECORDS_KEY, LEGACY_PAYLOAD_KEY])
  const clip = await readClipboardPayload()
  if (clip) {
    await writeClipboardText('')
  }
  renderRecordsList()
  renderClipboardCard(null)
  showStatus('已清空全部已保存的登录态', 'success')
}

async function init() {
  await Promise.all([detectActiveTab(), loadSettings(), loadRecords()])
  settingsScope = activeOrigin ? 'site' : 'default'

  renderSettingsPanel()
  renderRecordsList()
  await Promise.all([probeCurrentPageAuth(), refreshClipboardPreview()])
}

els.btnExtract.addEventListener('click', handleExtract)
els.btnClearPage.addEventListener('click', handleClearCurrentPage)
els.btnCopyExtractData.addEventListener('click', () => handleCopyExtractCommand('data'))
els.btnCopyExtractApply.addEventListener('click', () => handleCopyExtractCommand('apply'))
els.btnClipSave.addEventListener('click', handleClipboardSaveOnly)
els.btnClipApply.addEventListener('click', handleClipboardApply)
els.scopeSite.addEventListener('click', () => handleSwitchSettingsScope('site'))
els.scopeDefault.addEventListener('click', () => handleSwitchSettingsScope('default'))
els.btnSaveSettings.addEventListener('click', handleSaveSettings)
els.btnResetSite.addEventListener('click', handleResetSiteConfig)
els.btnManualImport.addEventListener('click', handleManualImport)
els.btnClearAll.addEventListener('click', handleClearAll)

init()
