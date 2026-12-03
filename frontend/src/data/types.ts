/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

// 模块挂起（hold）规则：执行 action 前，要求本记录通过 match_field 关联的
// source 模块记录已经处于 source_status；require_link 为 false 时未关联的
// 既有记录不受门禁限制（保持兼容）。
export type HoldRule = {
  action: string
  source: string
  match_field: string
  source_match_field?: string
  source_status: string
  require_link?: boolean
  message: string
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: HoldRule | null
  metrics: string[]
}

// 手机端提交回执：登记在页面反馈返回前被系统回收（页面终止）时，回执已落盘，
// 恢复后凭它判断原提交是否已持久化、重试是否会产生第二条。
export type SubmissionReceipt = {
  id: string
  module: string
  status: '待回收' | '已回收'
  entryId: number | null
  createdAt: string
  acknowledgedAt: string | null
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
