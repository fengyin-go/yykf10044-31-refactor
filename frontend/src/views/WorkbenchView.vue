<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <!-- 生长记录：展示页面被回收后尚未收回的提交回执，恢复时据此重放原提交。 -->
    <section v-if="meta.key === 'growth' && pendingReceiptRows.length" class="retest-panel" data-testid="pending-receipts">
      <h3>待回收的生长登记回执</h3>
      <ul class="receipt-list">
        <li v-for="receipt in pendingReceiptRows" :key="receipt.id" :data-testid="`receipt-${receipt.id}`">
          回执 {{ receipt.id }}
          <template v-if="receipt.entryId !== null">（已落盘，记录号 {{ receipt.entryId }}）</template>
          <template v-else>（尚未落盘）</template>
          <button class="link" type="button" :data-testid="`replay-${receipt.id}`" @click="replayReceipt(receipt.id)">
            重放原提交
          </button>
          <button class="link" type="button" :data-testid="`ack-${receipt.id}`" @click="ackReceipt(receipt.id)">
            回收回执
          </button>
        </li>
      </ul>
    </section>

    <!-- 根系检查：生长登记同步来的复测待办，从这里接手、改绑并核对生长编号。 -->
    <section v-if="meta.key === 'root'" class="retest-panel" data-testid="retest-panel">
      <h3>根系复测待办（来自已确认的生长登记）</h3>
      <p v-if="!retestTodos.length" class="empty-state">暂无待办的根系复测任务</p>
      <article
        v-for="todo in retestTodos"
        :key="String(todo.id)"
        class="retest-card"
        :data-testid="`retest-${todo.id}`"
      >
        <header class="retest-head">
          <span>根系记录 {{ todo.id }}</span>
          <span>关联生长登记编号：<strong data-testid="retest-growth-no">{{ todo['生长登记编号'] }}</strong></span>
          <span>来源：{{ todo['复测来源'] }}</span>
          <span>状态：{{ todo.status }}</span>
        </header>
        <div class="retest-actions">
          <button class="btn" type="button" :data-testid="`adopt-open-${todo.id}`" @click="openAdopt(todo.id)">
            接手复测
          </button>
          <button class="btn" type="button" :data-testid="`reference-${todo.id}`" @click="checkReference(todo.id)">
            核对生长编号
          </button>
          <label class="rebind-item">
            <span>改绑新测量号</span>
            <input v-model="rebindValues[todo.id]" :data-testid="`rebind-input-${todo.id}`" placeholder="输入新的生长登记编号" />
          </label>
          <button class="btn" type="button" :data-testid="`rebind-${todo.id}`" @click="rebind(todo.id)">
            改绑
          </button>
        </div>
        <form v-if="adoptId === todo.id" class="adopt-form" :data-testid="`adopt-form-${todo.id}`" @submit.prevent="submitAdopt(todo.id)">
          <label v-for="field in meta.fields" :key="field" class="create-field">
            <span>{{ field }}</span>
            <input
              v-model="adoptValues[field]"
              :data-testid="`adopt-${todo.id}-${field}`"
              :required="meta.fields.slice(0, 3).includes(field)"
            />
          </label>
          <div class="page-actions">
            <button class="btn" type="button" @click="adoptId = null">取消</button>
            <button class="btn primary" type="submit" :data-testid="`adopt-submit-${todo.id}`">确认接手登记</button>
          </div>
        </form>
      </article>
    </section>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="cancelCreate">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text" data-testid="page-message">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  acknowledgeSubmission,
  adoptRootRetest,
  beginSubmission,
  createEntry,
  downloadEntries,
  listEntries,
  listRootRetestTodos,
  moduleMeta,
  rebindRootRetest,
  reconcileGrowthSubmission,
  rootGrowthReference,
  runAction as applyAction,
} from '@/api/local-service'
import { discardReceipt } from '@/data/receipts'
import type { EntryRow, SubmissionReceipt } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
// 每次登记表单对应一笔提交回执：先取凭据再落盘，页面被回收后可凭它幂等重放。
const activeReceiptId = ref<string | null>(null)
const pendingReceiptRows = ref<SubmissionReceipt[]>([])
const retestTodos = ref<EntryRow[]>([])
const adoptId = ref<number | null>(null)
const adoptValues = ref<Record<string, string>>({})
const rebindValues = ref<Record<number, string>>({})
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  activeReceiptId.value = beginSubmission(meta.key).id
  showCreate.value = true
}

function cancelCreate() {
  if (activeReceiptId.value) {
    discardReceipt(activeReceiptId.value)
    activeReceiptId.value = null
  }
  showCreate.value = false
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value, activeReceiptId.value ?? undefined)
    if (!result.ok) {
      // 缺项等失败回执已作废，重新取一笔，保证用户改完再提交仍走幂等通道。
      activeReceiptId.value = beginSubmission(meta.key).id
      throw new Error(result.message)
    }
    if (result.receipt && !result.replayed) {
      acknowledgeSubmission(result.receipt.id)
    }
    activeReceiptId.value = null
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

/** 页面恢复后重放原提交：回执已关联记录时直接返回原记录，不会产生第二条。 */
async function replayReceipt(receiptId: string) {
  errorMessage.value = ''
  const result = createEntry(meta.key, createValues.value, receiptId)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  acknowledgeSubmission(receiptId)
  await reload()
}

function ackReceipt(receiptId: string) {
  const result = acknowledgeSubmission(receiptId)
  errorMessage.value = result.ok ? '' : result.message
  void reload()
}

function openAdopt(rootId: number) {
  adoptId.value = rootId
  adoptValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
}

async function submitAdopt(rootId: number) {
  errorMessage.value = ''
  const result = adoptRootRetest(rootId, adoptValues.value)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  adoptId.value = null
  await reload()
}

function rebind(rootId: number) {
  errorMessage.value = ''
  const result = rebindRootRetest(rootId, rebindValues.value[rootId] ?? '')
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  rebindValues.value[rootId] = ''
  void reload()
}

function checkReference(rootId: number) {
  const result = rootGrowthReference(rootId)
  errorMessage.value = result.message
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    if (meta.key === 'root') {
      retestTodos.value = listRootRetestTodos()
    }
    if (meta.key === 'growth') {
      pendingReceiptRows.value = reconcileGrowthSubmission().pendingReceipts
    }
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>

<style scoped>
.retest-panel {
  border: 1px solid var(--border-color, #d9dee5);
  border-radius: 8px;
  padding: 12px 16px;
  margin-bottom: 16px;
  background: #f8fafc;
}
.retest-panel h3 {
  margin: 0 0 8px;
  font-size: 15px;
}
.receipt-list {
  margin: 0;
  padding-left: 18px;
}
.retest-card {
  border-top: 1px dashed #c8d0da;
  padding: 10px 0;
}
.retest-head {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 8px;
  font-size: 13px;
}
.retest-actions {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}
.rebind-item {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  font-size: 13px;
}
.adopt-form {
  margin-top: 10px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
}
</style>
