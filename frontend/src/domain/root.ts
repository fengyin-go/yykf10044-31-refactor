import type { EntryRow } from '@/data/types'
import { defineMeasurement } from './measurement'

export const MODULE = 'root'
export const ENTITY = '根系检查'
export const NAME = '根系检查'
export const OPERATION_TERM = "确认根系"
export const FIELDS = ["检查日期", "根系深度", "须根密度", "病害迹象", "登记编号", "负责人", "附注"]
export const REQUIRED_FIELDS = ["检查日期", "根系深度", "须根密度"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认根系": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

// 生长 → 根系复测交接用的内部字段：不进 FIELDS，因此表格列、CSV 表头、
// 登记表单的字段次序都保持原样，只用于复测待办的关联与追溯。
export const GROWTH_MODULE = 'growth'
export const GROWTH_LINK_FIELD = '生长登记编号'
export const RETEST_SOURCE_FIELD = '复测来源'
export const RETEST_SOURCE_SYNCED = '生长登记同步'
export const GROWTH_CONFIRMED_STATUS = '已确认'

// 测量登记校验收拢到共用测量字段约定，根系检查沿用自己的深度必填规则。
const measurement = defineMeasurement({ fields: FIELDS, requiredFields: REQUIRED_FIELDS })

export function validate(values: Record<string, string>): string[] {
  return measurement.validate(values)
}

/** 按根系检查字段约定裁剪输入（首尾空格），字段次序保持 FIELDS 不变。 */
export function trimValues(values: Record<string, string>): Record<string, string> {
  return measurement.trimValues(values)
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
