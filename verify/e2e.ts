/**
 * 端到端验证：生长登记 ↔ 根系复测交接、中断幂等、改绑规则、校验与提示保持。
 * 不依赖浏览器：localStorage 缺省时数据层走内存兜底。
 */
import {
  acknowledgeSubmission,
  adoptRootRetest,
  beginSubmission,
  createEntry,
  exportEntries,
  listEntries,
  listRootRetestTodos,
  pendingReceipts,
  rebindRootRetest,
  reconcileGrowthSubmission,
  rootGrowthReference,
  runAction,
  syncRootRetestTodo,
} from '../frontend/src/api/local-service'
import { resetReceipts } from '../frontend/src/data/receipts'
import { listRows, saveRows } from '../frontend/src/data/local-store'
import * as rootDomain from '../frontend/src/domain/root'
import * as growthDomain from '../frontend/src/domain/growth'

let failures = 0
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    console.log(`  ✓ ${name}`)
  } else {
    failures += 1
    console.error(`  ✗ ${name} ${detail}`)
  }
}

// 干净起点：直接置空两个模块（resetModule 会恢复种子数据，这里要确定性空表）
saveRows('growth', [])
saveRows('root', [])
resetReceipts()

console.log('场景0：既有缺项提示、裁剪、字段次序与 CSV 保持不变')
const miss0 = createEntry('growth', { 记录日期: '  ', 株高变化: '', 胸径变化: '9' })
check('生长缺项提示原样', !miss0.ok && miss0.message === '缺少必填字段：记录日期、株高变化')
const receipt0 = beginSubmission('growth')
const created12 = createEntry('growth', {
  记录日期: ' 2026-12-02 ',
  株高变化: ' 12 ',
  胸径变化: ' 3 ',
  冠幅变化: ' 5 ',
  登记编号: ' GROW-TEST-12 ',
  负责人: ' 甲 ',
  附注: ' ',
}, receipt0.id)
check('带空格 12 登记成功', created12.ok && created12.entryId === 1, created12.message)
acknowledgeSubmission(receipt0.id)
const g1 = created12.entryId!
{
  const row = listRows('growth').find((r) => Number(r.id) === g1)!
  check('裁剪结果为 12（首尾空格清理）', row['株高变化'] === '12' && row['登记编号'] === 'GROW-TEST-12')
  check('生长字段次序不变', JSON.stringify(growthDomain.FIELDS.map((f) => row[f] !== undefined ? f : f)) === JSON.stringify(growthDomain.FIELDS))
  const rootHeader = exportEntries('root').content.replace(/^﻿/, '').split('\n')[0]
  check('根系 CSV 表头不含内部关联字段', rootHeader.includes('生长登记编号') === false)
  const growthHeader = exportEntries('growth').content.replace(/^﻿/, '').split('\n')[0]
  const expectedHeader = ['id', ...growthDomain.FIELDS, 'status'].map((h) => `"${h}"`).join(',')
  check('生长 CSV 表头次序不变', growthHeader === expectedHeader, growthHeader)
}

console.log('场景1：成功结果同步到根系复测待办，同株幂等只建一条')
let todos = listRootRetestTodos()
check('同步出一条根系复测待办', todos.length === 1)
const r1 = Number(todos[0].id)
check('待办关联生长编号 GROW-TEST-12', todos[0][rootDomain.GROWTH_LINK_FIELD] === 'GROW-TEST-12')
check('待办来源标注为生长登记同步', todos[0][rootDomain.RETEST_SOURCE_FIELD] === '生长登记同步')
check('待办根系业务字段为空（等技师接手）', rootDomain.FIELDS.every((f) => todos[0][f] === ''))
check('待办为草稿态', todos[0].status === '草稿')
{
  const again = syncRootRetestTodo(listRows('growth').find((r) => Number(r.id) === g1)!)
  check('重复同步不产生第二条', again.ok && listRootRetestTodos().length === 1)
}

console.log('场景2：前一笔生长未确认，根系不能接手；缺深度按根系原提示拦截')
{
  const blocked = adoptRootRetest(r1, { 检查日期: '2026-12-02', 根系深度: '20', 须根密度: '中' })
  check('生长未确认时接手被拒', !blocked.ok && blocked.message === '关联的生长登记尚未确认，不能接手本次根系复测')
  const confirm = runAction('growth', g1, '确认生长')
  check('确认生长成功', confirm.ok && confirm.message.includes('已确认'), confirm.message)
  const missDepth = adoptRootRetest(r1, { 检查日期: '2026-12-02', 根系深度: '  ', 须根密度: '中' })
  check('缺根系深度走根系自己的缺项提示', !missDepth.ok && missDepth.message === '缺少必填字段：根系深度', missDepth.message)
  const before = listRows('root').length
  const adopted = adoptRootRetest(r1, { 检查日期: '2026-12-02', 根系深度: '20', 须根密度: '中', 病害迹象: '无', 登记编号: 'ROOT-T1', 负责人: '乙', 附注: '' })
  check('补齐后接手登记成功（不新增行）', adopted.ok && adopted.entryId === r1 && listRows('root').length === before, adopted.message)
  check('接手后仍保留生长关联', listRows('root').find((r) => Number(r.id) === r1)![rootDomain.GROWTH_LINK_FIELD] === 'GROW-TEST-12')
}

console.log('场景3：根系确认门禁与生长编号核对；无关联的既有记录兼容')
{
  const ref = rootGrowthReference(r1)
  check('可核对实际使用的生长编号', ref.ok && ref.growthNo === 'GROW-TEST-12' && ref.growthStatus === '已确认', ref.message)
  const confirmed = runAction('root', r1, '确认根系')
  check('关联已确认生长后根系可确认', confirmed.ok, confirmed.message)
  saveRows('root', [...listRows('root'), { id: 99, status: '草稿', pending: true, abnormal: false, ...Object.fromEntries(rootDomain.FIELDS.map((f) => [f, 'x'])) }])
  const legacy = runAction('root', 99, '确认根系')
  check('未关联来源的既有记录仍可直接确认（兼容）', legacy.ok, legacy.message)
}

console.log('场景4：中断恢复——持久化已发生、反馈未回时终止页面')
let g2 = 0
let t2 = 0
{
  const receipt = beginSubmission('growth')
  const first = createEntry('growth', {
    记录日期: '2026-12-02', 株高变化: ' 12 ', 胸径变化: '3',
    冠幅变化: '', 登记编号: 'GROW-CRASH-12', 负责人: '甲', 附注: '',
  }, receipt.id)
  check('中断前记录已落盘', first.ok)
  g2 = first.entryId!
  check('回执仍待回收（页面反馈未回）', pendingReceipts('growth').some((r) => r.id === receipt.id && r.entryId === g2))
  const rec = reconcileGrowthSubmission()
  check('恢复时拿到旧生长表的未回收执', rec.pendingReceipts.some((r) => r.id === receipt.id))
  check('恢复时拿到本地已登记的复测草稿（两个来源并存）', rec.localTodos.some((t) => t[rootDomain.GROWTH_LINK_FIELD] === 'GROW-CRASH-12'))
  t2 = Number(rec.localTodos.find((t) => t[rootDomain.GROWTH_LINK_FIELD] === 'GROW-CRASH-12')!.id)
  const adoptBlocked = adoptRootRetest(t2, { 检查日期: '2026-12-02', 根系深度: '20', 须根密度: '中' })
  check('未确认的中断笔不能交给后续测量', !adoptBlocked.ok && adoptBlocked.message === '关联的生长登记尚未确认，不能接手本次根系复测')
  const holdBlocked = runAction('root', t2, '确认根系')
  check('动作门禁同样拦截未确认依据', !holdBlocked.ok && holdBlocked.message === '关联的生长登记尚未确认，不能确认本次根系复测')
  runAction('growth', g2, '确认生长')
  const missHere = adoptRootRetest(t2, { 检查日期: '2026-12-02', 根系深度: '', 须根密度: '中' })
  check('确认可采用后，按根系原提示处理缺深度', missHere.message === '缺少必填字段：根系深度', missHere.message)
  // 故意不完成接手，保留为未办任务，供场景5改绑
  const replay = createEntry('growth', { 记录日期: '2026-12-02', 株高变化: '12', 胸径变化: '3', 登记编号: 'GROW-CRASH-12' }, receipt.id)
  check('原提交重试不产生第二条', replay.ok && replay.replayed === true && replay.entryId === g2)
  const count12 = listRows('growth').filter((r) => r['登记编号'] === 'GROW-CRASH-12').length
  check('恢复后核对生长只有一条', count12 === 1)
  acknowledgeSubmission(receipt.id)
  check('回收后无待回收执', pendingReceipts('growth').length === 0)
  const independent = createEntry('growth', { 记录日期: '2026-12-02', 株高变化: '7', 胸径变化: '2', 登记编号: 'GROW-INDEP-1', 负责人: '丙' })
  check('独立实测仍可新建（无回执）', independent.ok && independent.replayed !== true)
}

console.log('场景5：更正值 14 另开测量号；未办改绑、已办仍引用原 12')
{
  const r14 = beginSubmission('growth')
  const created14 = createEntry('growth', {
    记录日期: '2026-12-02', 株高变化: '14', 胸径变化: '3',
    冠幅变化: '', 登记编号: 'GROW-TEST-14', 负责人: '甲', 附注: '',
  }, r14.id)
  acknowledgeSubmission(r14.id)
  check('更正值 14 另开一个测量号', created14.ok)
  const g14 = created14.entryId!
  check('14 与原 12 是两条不同生长记录', g14 !== g2 && listRows('growth').filter((r) => ['GROW-TEST-12', 'GROW-TEST-14'].includes(String(r['登记编号']))).length === 2)
  const c14 = runAction('growth', g14, '确认生长')
  check('新测量 14 已确认', c14.ok)
  const pendingTodo = listRootRetestTodos().find((t) => t[rootDomain.GROWTH_LINK_FIELD] === 'GROW-CRASH-12')!
  const rebind = rebindRootRetest(Number(pendingTodo.id), ' GROW-TEST-14 ')
  check('未办复测改绑到 14 成功（输入带空格也裁剪）', rebind.ok, rebind.message)
  const refNow = rootGrowthReference(Number(pendingTodo.id))
  check('改绑后核对指向 14', refNow.growthNo === 'GROW-TEST-14')
  const rejectRebind = rebindRootRetest(r1, 'GROW-TEST-14')
  check('已确认复测拒绝改绑，仍用原依据', !rejectRebind.ok && rejectRebind.message.includes('已确认'))
  const refOld = rootGrowthReference(r1)
  check('已办任务仍引用原依据 GROW-TEST-12', refOld.growthNo === 'GROW-TEST-12')
  const bad = rebindRootRetest(Number(pendingTodo.id), 'GROW-NOPE')
  check('改绑目标不存在被拒', !bad.ok && bad.message === '改绑的生长登记不存在或尚未确认，不能改绑')
  const empty = rebindRootRetest(Number(pendingTodo.id), '   ')
  check('改绑号为空走缺项提示', !empty.ok && empty.message === '缺少必填字段：生长登记编号')
}

console.log('场景6：校验失败仍不得登记，失败回执作废')
{
  const before = listEntries('growth').total
  const r = beginSubmission('growth')
  const fail = createEntry('growth', { 记录日期: '', 株高变化: '', 胸径变化: '' }, r.id)
  check('生长缺项不得登记', !fail.ok && listEntries('growth').total === before)
  check('失败回执已作废', pendingReceipts('growth').every((x) => x.id !== r.id))
  const badReceipt = createEntry('growth', { 记录日期: '2026-12-02', 株高变化: '1', 胸径变化: '1', 登记编号: 'X' }, 'RCPT-growth-not-exist')
  check('失效回执被拒绝', !badReceipt.ok && badReceipt.message === '提交回执不存在或已失效，请重新登记')
}

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)
