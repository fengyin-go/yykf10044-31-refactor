import type { EntryRow } from '@/data/types'
import { defineMeasurement } from './measurement'

export const MODULE = 'growth'
export const ENTITY = '生长记录'
export const NAME = '生长记录'
export const OPERATION_TERM = "确认生长"
export const FIELDS = ["记录日期", "株高变化", "胸径变化", "冠幅变化", "登记编号", "负责人", "附注"]
export const REQUIRED_FIELDS = ["记录日期", "株高变化", "胸径变化"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认生长": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

// 测量登记校验收拢到共用测量字段约定，生长记录沿用既有必填项与缺项判定。
const measurement = defineMeasurement({ fields: FIELDS, requiredFields: REQUIRED_FIELDS })

export function validate(values: Record<string, string>): string[] {
  return measurement.validate(values)
}

/** 按生长记录字段约定裁剪输入（首尾空格），字段次序保持 FIELDS 不变。 */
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
