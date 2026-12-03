import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import {
  acknowledgeReceipt,
  bindReceiptEntry,
  discardReceipt,
  getReceipt,
  listReceipts,
  startReceipt,
} from '@/data/receipts'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult, SubmissionReceipt } from '@/data/types'
import { domainFor } from '@/domain'
import * as growthDomain from '@/domain/growth'
import * as rootDomain from '@/domain/root'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

/**
 * 登记一条记录。
 *
 * 幂等约定（应对页面在「持久化已发生、反馈还没回来」时被系统回收）：
 * - 带 receiptId 且回执已关联记录：原提交重试，直接返回既有记录，不产生第二条；
 * - 带 receiptId 且回执尚未关联：原提交第一次落盘，登记后把记录号绑回回执；
 * - 不带 receiptId：独立实测，照常新建一条；
 * - 缺项校验失败时不登记，并作废本次待回收回执。
 * 缺项提示、登记成功提示与字段裁剪结果保持原样。
 */
export function createEntry(
  key: string,
  values: Record<string, string>,
  receiptId?: string,
): ActionResult & { entryId?: number; receipt?: SubmissionReceipt; replayed?: boolean } {
  const meta = moduleMeta(key)
  const domain = domainFor(key)
  const receipt = receiptId ? getReceipt(receiptId) : undefined
  if (receiptId && !receipt) {
    return { ok: false, message: '提交回执不存在或已失效，请重新登记' }
  }
  if (receipt && receipt.module !== key) {
    return { ok: false, message: '提交回执与当前登记模块不一致' }
  }
  // 原提交重试：回执已关联记录，说明持久化早已发生，幂等返回同一条。
  if (receipt && receipt.entryId !== null) {
    const existing = listRows(key).find((row) => Number(row.id) === receipt.entryId)
    if (existing) {
      return {
        ok: true,
        message: `${meta.entity}已登记`,
        entryId: Number(existing.id),
        receipt,
        replayed: true,
      }
    }
  }

  const missing = domain.validate(values)
  if (missing.length) {
    if (receipt) discardReceipt(receipt.id)
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])

  let boundReceipt = receipt
  if (receipt) {
    boundReceipt = bindReceiptEntry(receipt.id, id) ?? receipt
  }
  // 生长记录登记成功后，把复测待办同步到根系检查（同株幂等，只建一次）。
  if (key === growthDomain.MODULE) {
    syncRootRetestTodo(entry)
  }
  return { ok: true, message: `${meta.entity}已登记`, entryId: id, receipt: boundReceipt }
}

/** 页面确认收到登记反馈后回收回执；恢复重试前先回收，原提交不会再产生第二条。 */
export function acknowledgeSubmission(receiptId: string): ActionResult {
  const receipt = acknowledgeReceipt(receiptId)
  if (!receipt) {
    return { ok: false, message: '提交回执不存在或已失效' }
  }
  return { ok: true, message: '提交回执已回收' }
}

/** 打开登记表单时先取一笔提交凭据，保证落盘动作先于页面反馈可追溯。 */
export function beginSubmission(key: string): SubmissionReceipt {
  moduleMeta(key)
  return startReceipt(key)
}

export function pendingReceipts(key?: string): SubmissionReceipt[] {
  return listReceipts(key).filter((receipt) => receipt.status === '待回收')
}

/**
 * 生长登记成功后同步根系复测待办。同一生长登记编号只建一条（幂等），
 * 根系字段次序不变：关联信息只写内部字段，不新增 meta.fields 里的列。
 */
export function syncRootRetestTodo(growthRow: EntryRow): ActionResult & { rootId?: number } {
  const growthNo = String(growthRow[growthDomain.FIELDS[4]] ?? '').trim()
  if (!growthNo) {
    return { ok: false, message: '生长登记缺少登记编号，无法同步根系复测待办' }
  }
  const rootRows = listRows(rootDomain.MODULE)
  const existed = rootRows.some((row) => String(row[rootDomain.GROWTH_LINK_FIELD] ?? '') === growthNo)
  if (existed) {
    const found = rootRows.find((row) => String(row[rootDomain.GROWTH_LINK_FIELD] ?? '') === growthNo)
    return { ok: true, message: '根系复测待办已存在，无需重复同步', rootId: Number(found?.id) }
  }
  const rootMeta = moduleMeta(rootDomain.MODULE)
  const id = Math.max(0, ...rootRows.map((row) => Number(row.id) || 0)) + 1
  const todo: EntryRow = {
    id,
    ...Object.fromEntries(rootMeta.fields.map((field) => [field, ''])),
    status: rootMeta.statuses[0],
    pending: true,
    abnormal: false,
    [rootDomain.GROWTH_LINK_FIELD]: growthNo,
    [rootDomain.RETEST_SOURCE_FIELD]: rootDomain.RETEST_SOURCE_SYNCED,
  }
  saveRows(rootDomain.MODULE, [...rootRows, todo])
  return { ok: true, message: '生长登记结果已同步为根系复测待办', rootId: id }
}

/** 根系页恢复时看到的复测待办：来自生长登记同步、尚未确认的本株任务。 */
export function listRootRetestTodos(): EntryRow[] {
  return listRows(rootDomain.MODULE).filter(
    (row) =>
      Boolean(String(row[rootDomain.GROWTH_LINK_FIELD] ?? '').trim()) &&
      row.status !== rootDomain.STATUS_ORDER[2],
  )
}

function findGrowthByNo(growthNo: string): EntryRow | undefined {
  return listRows(growthDomain.MODULE).find(
    (row) => String(row[growthDomain.FIELDS[4]] ?? '').trim() === growthNo,
  )
}

/**
 * 技师从根系入口接手复测：沿用根系自己的必填规则（含根系深度），
 * 并要求关联的同株前一笔生长登记确已确认；任一校验失败都不得登记。
 */
export function adoptRootRetest(
  rootId: number,
  values: Record<string, string>,
): ActionResult & { entryId?: number } {
  const rootRows = listRows(rootDomain.MODULE)
  const index = rootRows.findIndex((row) => Number(row.id) === rootId)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${rootId} 的${rootDomain.ENTITY}` }
  }
  const target = rootRows[index]
  if (target.status === rootDomain.STATUS_ORDER[2]) {
    return { ok: false, message: '该根系复测已确认，不能再次接手登记' }
  }
  const growthNo = String(target[rootDomain.GROWTH_LINK_FIELD] ?? '').trim()
  if (!growthNo) {
    return { ok: false, message: '该根系检查未关联生长登记，不能按复测流程接手' }
  }
  const growthRow = findGrowthByNo(growthNo)
  if (!growthRow || growthRow.status !== rootDomain.GROWTH_CONFIRMED_STATUS) {
    return { ok: false, message: '关联的生长登记尚未确认，不能接手本次根系复测' }
  }
  const missing = rootDomain.validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const meta = moduleMeta(rootDomain.MODULE)
  const trimmed = rootDomain.trimValues(values)
  const updated: EntryRow = {
    ...target,
    ...Object.fromEntries(meta.fields.map((field) => [field, trimmed[field] ?? ''])),
  }
  const next = [...rootRows]
  next[index] = updated
  saveRows(rootDomain.MODULE, next)
  return { ok: true, message: `${rootDomain.ENTITY}已登记`, entryId: Number(updated.id) }
}

/**
 * 量尺读错后的改绑：只允许把「尚未完成（未确认）」的复测改到新测量号；
 * 已经确认的复测仍用原依据，拒绝改绑。新测量号必须是一笔已确认的生长登记。
 */
export function rebindRootRetest(rootId: number, newGrowthNo: string): ActionResult {
  const growthNo = newGrowthNo.trim()
  if (!growthNo) {
    return { ok: false, message: '缺少必填字段：生长登记编号' }
  }
  const rootRows = listRows(rootDomain.MODULE)
  const index = rootRows.findIndex((row) => Number(row.id) === rootId)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${rootId} 的${rootDomain.ENTITY}` }
  }
  const target = rootRows[index]
  if (target.status === rootDomain.STATUS_ORDER[2]) {
    return { ok: false, message: '该根系复测已确认，仍以原生长登记为依据，不能改绑' }
  }
  const growthRow = findGrowthByNo(growthNo)
  if (!growthRow || growthRow.status !== rootDomain.GROWTH_CONFIRMED_STATUS) {
    return { ok: false, message: '改绑的生长登记不存在或尚未确认，不能改绑' }
  }
  const previous = String(target[rootDomain.GROWTH_LINK_FIELD] ?? '')
  const updated: EntryRow = { ...target, [rootDomain.GROWTH_LINK_FIELD]: growthNo }
  const next = [...rootRows]
  next[index] = updated
  saveRows(rootDomain.MODULE, next)
  return {
    ok: true,
    message: previous
      ? `根系复测已改绑：生长登记编号 ${previous} → ${growthNo}`
      : `根系复测已绑定生长登记编号 ${growthNo}`,
  }
}

/** 核对一笔根系复测实际使用的生长编号（已确认的复测仍指向原依据）。 */
export function rootGrowthReference(rootId: number): ActionResult & { growthNo?: string; growthStatus?: string } {
  const target = listRows(rootDomain.MODULE).find((row) => Number(row.id) === rootId)
  if (!target) {
    return { ok: false, message: `没有找到编号为 ${rootId} 的${rootDomain.ENTITY}` }
  }
  const growthNo = String(target[rootDomain.GROWTH_LINK_FIELD] ?? '').trim()
  if (!growthNo) {
    return { ok: false, message: '该根系检查未关联生长登记，无生长编号可核对' }
  }
  const growthRow = findGrowthByNo(growthNo)
  return {
    ok: true,
    message: `根系复测实际使用的生长登记编号为 ${growthNo}（生长记录当前状态「${growthRow?.status ?? '未找到'}」）`,
    growthNo,
    growthStatus: growthRow?.status,
  }
}

/**
 * 根系页恢复时核对本株两个来源的提交状态：
 * - 旧生长表的未回收执（待回收回执，可能已带登记号）；
 * - 已在本地登记的草稿（复测待办）。
 * 恢复方据此决定是幂等重放原提交，还是直接接手本地草稿。
 */
export function reconcileGrowthSubmission(): {
  pendingReceipts: SubmissionReceipt[]
  localTodos: EntryRow[]
} {
  return {
    pendingReceipts: pendingReceipts(growthDomain.MODULE),
    localTodos: listRootRetestTodos(),
  }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = String(rows[index][hold.match_field] ?? '').trim()
    if (!link) {
      // 未关联来源记录的既有数据：require_link 为假时保持兼容，不加门禁。
      if (hold.require_link) {
        return { ok: false, message: hold.message }
      }
    } else {
      const sourceField = hold.source_match_field ?? hold.match_field
      const confirmed = listRows(hold.source).some(
        (row) => String(row[sourceField] ?? '').trim() === link && row.status === hold.source_status,
      )
      if (!confirmed) {
        return { ok: false, message: hold.message }
      }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
