/**
 * 共用测量字段约定：手机端各测量模块（生长记录、根系检查等）原来各自写了一遍
 * 字段裁剪和缺项判断，这里收拢成同一份约定。
 *
 * 约定保持既有行为：
 * - 裁剪只做首尾空格清理，字段次序由调用方传入，本模块不重排；
 * - 缺项判断对空串和纯空格一视同仁，返回缺项字段名（保持原次序）；
 * - 中文缺项提示仍由数据服务统一拼接，本模块只负责给出缺项字段。
 */

export type MeasurementConvention = {
  /** 模块全部字段，次序即登记/展示次序，本模块不会调整。 */
  fields: string[]
  /** 必填字段，次序即缺项提示里的拼接次序。 */
  requiredFields: string[]
}

/** 按字段约定裁剪输入值：只保留约定字段，并对每个值做首尾空格清理。 */
export function trimMeasurementValues(
  fields: string[],
  values: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    fields.map((field) => [field, values[field]?.trim() ?? '']),
  )
}

/** 按必填字段约定找出缺项（空串或纯空格都算缺），保持必填字段原次序。 */
export function missingMeasurementFields(
  requiredFields: string[],
  values: Record<string, string>,
): string[] {
  return requiredFields.filter((field) => !values[field]?.trim())
}

/** 一次给出裁剪后的字段值和缺项字段，供测量模块登记校验共用。 */
export function inspectMeasurement(
  convention: MeasurementConvention,
  values: Record<string, string>,
): { trimmed: Record<string, string>; missing: string[] } {
  return {
    trimmed: trimMeasurementValues(convention.fields, values),
    missing: missingMeasurementFields(convention.requiredFields, values),
  }
}

/** 测量模块的标准定义片段：各模块保留自己的常量名，校验逻辑统一走这里。 */
export function defineMeasurement(convention: MeasurementConvention) {
  return {
    fields: convention.fields,
    requiredFields: convention.requiredFields,
    trimValues(values: Record<string, string>): Record<string, string> {
      return trimMeasurementValues(convention.fields, values)
    },
    validate(values: Record<string, string>): string[] {
      return missingMeasurementFields(convention.requiredFields, values)
    },
  }
}
