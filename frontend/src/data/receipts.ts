import type { SubmissionReceipt } from './types'

// 提交回执独立持久化：和业务记录分开存。页面在「持久化已发生、反馈还没回来」
// 时被系统回收，恢复后仍能读到待回收回执，凭它做幂等重放而不是再登记一条。
const RECEIPT_KEY = 'nursery-marker:receipts'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readReceipts(): SubmissionReceipt[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return receiptCache ?? []
  }
  const raw = window.localStorage.getItem(RECEIPT_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as SubmissionReceipt[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

let receiptCache: SubmissionReceipt[] | null = null

function allReceipts(): SubmissionReceipt[] {
  if (receiptCache === null) {
    receiptCache = readReceipts()
  }
  return receiptCache
}

function persist(receipts: SubmissionReceipt[]): void {
  receiptCache = receipts
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(RECEIPT_KEY, JSON.stringify(receipts))
  }
}

/** 生成一笔待回收回执：在业务记录落盘前先落盘，模拟手机端先拿到提交凭据。 */
export function startReceipt(module: string): SubmissionReceipt {
  const receipts = allReceipts()
  const seq = receipts.length + 1
  const receipt: SubmissionReceipt = {
    id: `RCPT-${module}-${Date.now()}-${seq}`,
    module,
    status: '待回收',
    entryId: null,
    createdAt: new Date().toISOString(),
    acknowledgedAt: null,
  }
  persist([...receipts, receipt])
  return receipt
}

export function getReceipt(receiptId: string): SubmissionReceipt | undefined {
  return allReceipts().find((receipt) => receipt.id === receiptId)
}

/** 业务记录落盘后把回执关联到记录号，仍保持待回收，直到页面确认收到反馈。 */
export function bindReceiptEntry(receiptId: string, entryId: number): SubmissionReceipt | undefined {
  const receipts = allReceipts()
  const index = receipts.findIndex((receipt) => receipt.id === receiptId)
  if (index < 0) return undefined
  const updated: SubmissionReceipt = { ...receipts[index], entryId }
  const next = [...receipts]
  next[index] = updated
  persist(next)
  return updated
}

/** 页面反馈成功返回后回收回执；已回收的回执重放时不会再产生记录。 */
export function acknowledgeReceipt(receiptId: string): SubmissionReceipt | undefined {
  const receipts = allReceipts()
  const index = receipts.findIndex((receipt) => receipt.id === receiptId)
  if (index < 0) return undefined
  const updated: SubmissionReceipt = {
    ...receipts[index],
    status: '已回收',
    acknowledgedAt: new Date().toISOString(),
  }
  const next = [...receipts]
  next[index] = updated
  persist(next)
  return updated
}

/** 放弃本次提交（如缺项校验失败、用户取消）时作废待回收回执。 */
export function discardReceipt(receiptId: string): void {
  const receipts = allReceipts()
  persist(receipts.filter((receipt) => receipt.id !== receiptId))
}

export function listReceipts(module?: string): SubmissionReceipt[] {
  const receipts = allReceipts()
  return module ? receipts.filter((receipt) => receipt.module === module) : [...receipts]
}

/** 测试/重置用：清空全部回执。 */
export function resetReceipts(): void {
  persist([])
}

export function receiptStorageKey(): string {
  return RECEIPT_KEY
}

// 测试环境直接注入缓存，避免依赖全局 localStorage。
export function __seedReceiptsForTest(receipts: SubmissionReceipt[]): void {
  persist(clone(receipts))
}
