<template>
  <CrudTable title="笔记审核" entity-name="笔记" api-endpoint="/admin/posts" :columns="columns" :form-fields="[]"
    :search-fields="searchFields" :default-search-params="{ status: '2' }" :custom-actions="customActions"
    :show-create-button="false" :show-edit-button="false"
    @custom-action="handleCustomAction" @close-filter="emit('closeFilter')">
    <template #cell-preview="{ item }">
      <div>
        <span class="content-link" @click="openPreview(item, $event)" title="查看笔记预览">预览</span>
      </div>
    </template>
  </CrudTable>

  <div v-if="showPreview" class="audit-detailcard-readonly">
    <DetailCard :item="previewItem" :click-position="previewClickPosition" :page-mode="false"
      :disable-auto-fetch="true" :highlight-words="previewItem?.diagnosis?.words || []" @close="closePreview" />
  </div>

  <!-- 消息提示 -->
  <MessageToast v-if="showToast" :message="toastMessage" :type="toastType" @close="handleToastClose" />

  <!-- 删除确认弹窗 -->
  <ConfirmDialog v-model:visible="showDeleteModal" title="确认删除"
    :message="`确定要删除笔记《${selectedItem?.title || selectedItem?.id}》吗？此操作不可撤销。`" type="warning"
    confirm-text="删除" cancel-text="取消" @confirm="handleConfirmDelete" @cancel="showDeleteModal = false" />
</template>

<script setup>
import { ref } from 'vue'
import CrudTable from './components/CrudTable.vue'
import DetailCard from '@/components/DetailCard.vue'
import MessageToast from '@/components/MessageToast.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { apiConfig } from '@/config/api'

// CrudTable 在移动端应用筛选后会抛出 close-filter，这里转发给 AdminLayout 收起筛选面板
const emit = defineEmits(['closeFilter'])

// 消息提示状态
const showToast = ref(false)
const toastMessage = ref('')
const toastType = ref('success')

// 删除确认弹窗状态
const showDeleteModal = ref(false)
const selectedItem = ref(null)

// 消息提示方法
const showMessage = (message, type = 'success') => {
  toastMessage.value = message
  toastType.value = type
  showToast.value = true
}

const handleToastClose = () => {
  showToast.value = false
}

// 处理删除确认
const handleConfirmDelete = async () => {
  try {
    const response = await fetch(`${apiConfig.baseURL}/admin/posts/${selectedItem.value.id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    })
    const result = await response.json()
    if (result.code === 200) {
      showMessage('删除成功')
      // 刷新页面数据
      location.reload()
    } else {
      showMessage('删除失败: ' + result.message, 'error')
    }
  } catch (error) {
    console.error('删除失败:', error)
    showMessage('删除失败', 'error')
  } finally {
    showDeleteModal.value = false
    selectedItem.value = null
  }
}

// 获取认证头
const getAuthHeaders = () => {
  const headers = {
    'Content-Type': 'application/json'
  }

  const token = localStorage.getItem('admin_token')
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  return headers
}

// 表格列定义
const columns = [
  { key: 'id', label: 'ID', type: 'post-link', sortable: true },
  { key: 'user_display_id', label: '黑小帅号', type: 'user-link', sortable: false },
  { key: 'author_name', label: '用户昵称', sortable: false },
  { key: 'title', label: '标题', type: 'content', sortable: false },
  { key: 'status', label: '审核状态', type: 'status', statusMap: {
    2: { text: '待审核', class: 'status-pending' }
  } },
  { key: 'preview', label: '预览', type: 'slot', sortable: false },
  { key: 'created_at', label: '发布时间', type: 'date', sortable: true }
]

const showPreview = ref(false)
const previewItem = ref(null)
const previewClickPosition = ref({ x: 0, y: 0 })

// 搜索字段定义
const searchFields = [
  { key: 'status', label: '审核状态', type: 'select', options: [
    { value: '2', label: '待审核' },
    { value: '0', label: '已发布' },
    { value: '3', label: '未通过' }
  ] },
  { key: 'title', label: '标题', placeholder: '搜索标题' },
  { key: 'user_display_id', label: '用户黑小帅号', placeholder: '搜索用户黑小帅号' }
]

// 自定义操作按钮
const customActions = [
  { key: 'approve', icon: 'passed', title: '审核通过', class: 'btn-success' },
  { key: 'reject', icon: 'unpassed', title: '拒绝发布', class: 'btn-danger' },
  { key: 'delete', icon: 'delete', title: '删除', class: 'btn-outline' }
]

// 处理自定义操作
const handleCustomAction = async ({ action, item }) => {
  try {
    if (action === 'approve') {
      // 审核通过
      const response = await fetch(`${apiConfig.baseURL}/admin/posts/${item.id}/audit`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: 0 })
      })
      const result = await response.json()
      if (result.code === 200) {
        showMessage('审核通过成功')
        // 刷新页面数据
        location.reload()
      } else {
        showMessage('审核通过失败: ' + result.message, 'error')
      }
    } else if (action === 'reject') {
      // 拒绝发布
      const response = await fetch(`${apiConfig.baseURL}/admin/posts/${item.id}/audit`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: 3 })
      })
      const result = await response.json()
      if (result.code === 200) {
        showMessage('拒绝发布成功')
        // 刷新页面数据
        location.reload()
      } else {
        showMessage('拒绝发布失败: ' + result.message, 'error')
      }
    } else if (action === 'delete') {
      // 显示删除确认弹窗
      selectedItem.value = item
      showDeleteModal.value = true
    }
  } catch (error) {
    console.error('操作失败:', error)
    showMessage('操作失败', 'error')
  }
}

// 打开预览
const openPreview = async (item, event) => {
  try {
    previewClickPosition.value = {
      x: event?.clientX || 0,
      y: event?.clientY || 0
    }

    const response = await fetch(`${apiConfig.baseURL}/admin/posts/${item.id}`, {
      headers: getAuthHeaders()
    })
    const result = await response.json()
    if (result.code === 200) {
      previewItem.value = result.data
      showPreview.value = true
    } else {
      showMessage('获取笔记详情失败: ' + result.message, 'error')
    }
  } catch (error) {
    console.error('获取笔记详情失败:', error)
    showMessage('获取笔记详情失败', 'error')
  }
}

// 关闭预览
const closePreview = () => {
  showPreview.value = false
  previewItem.value = null
}
</script>

<style scoped>
/* 审核预览：只读模式（不改DetailCard源码，直接在此处禁用交互） */
.audit-detailcard-readonly :deep(.footer-actions) {
  display: none;
}

.audit-detailcard-readonly :deep(.author-avatar),
.audit-detailcard-readonly :deep(.author-name),
.audit-detailcard-readonly :deep(.user-hover-card-trigger),
.audit-detailcard-readonly :deep(.comment-avatar),
.audit-detailcard-readonly :deep(.comment-username),
.audit-detailcard-readonly :deep(.reply-username) {
  pointer-events: none;
}

.audit-detailcard-readonly :deep(button),
.audit-detailcard-readonly :deep(input),
.audit-detailcard-readonly :deep(textarea),
.audit-detailcard-readonly :deep(.follow-btn),
.audit-detailcard-readonly :deep(.follow-button),
.audit-detailcard-readonly :deep(.like-button),
.audit-detailcard-readonly :deep(.collect-button),
.audit-detailcard-readonly :deep(.comment-reply),
.audit-detailcard-readonly :deep(.reply-reply),
.audit-detailcard-readonly :deep(.comment-delete-btn),
.audit-detailcard-readonly :deep(.toggle-replies-btn),
.audit-detailcard-readonly :deep(.sort-menu),
.audit-detailcard-readonly :deep(.sort-option),
.audit-detailcard-readonly :deep(.comment-replay-icon),
.audit-detailcard-readonly :deep(.reply-replay-icon) {
  pointer-events: none;
}

.audit-detailcard-readonly :deep(.close-btn) {
  pointer-events: auto;
}

.audit-detailcard-readonly :deep(.nav-btn),
.audit-detailcard-readonly :deep(.mobile-nav-btn),
.audit-detailcard-readonly :deep(.slider-image),
.audit-detailcard-readonly :deep(.mobile-slider-image),
.audit-detailcard-readonly :deep(.image-zoomable),
.audit-detailcard-readonly :deep(video) {
  pointer-events: auto;
}
</style>