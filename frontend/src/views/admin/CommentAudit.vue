<template>
  <CrudTable title="评论审核" entity-name="评论" api-endpoint="/admin/comments"
    :columns="columns" :form-fields="[]" :search-fields="searchFields" :default-search-params="{ status: '0' }"
    :custom-actions="customActions" :show-create-button="false" :show-edit-button="false"
    @custom-action="handleCustomAction" @close-filter="emit('closeFilter')">
    <template #cell-preview="{ item }">
      <div>
        <span class="content-link" @click="openPreview(item, $event)" title="查看该评论在笔记中的位置">预览</span>
      </div>
    </template>
  </CrudTable>

  <div v-if="showPreview" class="audit-detailcard-readonly">
    <DetailCard :item="previewItem" :click-position="previewClickPosition" :page-mode="false"
      :disable-auto-fetch="true" :target-comment-id="previewCommentId" :highlight-words="previewHighlightWords"
      @close="closePreview" />
  </div>

  <!-- 消息提示 -->
  <MessageToast v-if="showToast" :message="toastMessage" :type="toastType" @close="handleToastClose" />

  <!-- 删除确认弹窗 -->
  <ConfirmDialog v-model:visible="showDeleteModal" title="确认删除"
    :message="`确定要删除评论「${selectedItem?.content || selectedItem?.id}」吗？此操作不可撤销。`" type="warning"
    confirm-text="删除" cancel-text="取消" @confirm="handleConfirmDelete" @cancel="showDeleteModal = false" />
</template>

<script setup>
import { ref } from 'vue'
import CrudTable from './components/CrudTable.vue'
import DetailCard from '@/components/DetailCard.vue'
import MessageToast from '@/components/MessageToast.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { apiConfig } from '@/config/api'
import { useCommentStore } from '@/stores/comment'
import { useCommentLikeStore } from '@/stores/commentLike'
import { formatTime } from '@/utils/timeFormat'
import { getDefaultAvatar } from '@/utils/imageUtils'

// CrudTable 在移动端应用筛选后会抛出 close-filter，这里转发给 AdminLayout 收起筛选面板
const emit = defineEmits(['closeFilter'])

const commentStore = useCommentStore()
const commentLikeStore = useCommentLikeStore()

const showToast = ref(false)
const toastMessage = ref('')
const toastType = ref('success')

const showDeleteModal = ref(false)
const selectedItem = ref(null)

const showPreview = ref(false)
const previewItem = ref(null)
const previewCommentId = ref(null)
const previewHighlightWords = ref([])
const previewClickPosition = ref({ x: 0, y: 0 })

const showMessage = (message, type = 'success') => {
  toastMessage.value = message
  toastType.value = type
  showToast.value = true
}

const handleToastClose = () => {
  showToast.value = false
}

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

const columns = [
  { key: 'id', label: 'ID', sortable: true },
  { key: 'user_display_id', label: '黑小帅号', type: 'user-link', sortable: false },
  { key: 'nickname', label: '用户昵称', sortable: false },
  { key: 'content', label: '评论内容', type: 'content', sortable: false },
  { key: 'status', label: '审核状态', type: 'status', statusMap: {
    0: { text: '待审核', class: 'status-pending' },
    1: { text: '已通过', class: 'status-approved' },
    2: { text: '已拒绝', class: 'status-rejected' }
  } },
  { key: 'preview', label: '预览', type: 'slot', sortable: false },
  { key: 'created_at', label: '评论时间', type: 'date', sortable: true }
]

const searchFields = [
  {
    key: 'status',
    label: '审核状态',
    type: 'select',
    options: [
      { value: '0', label: '待审核' },
      { value: '1', label: '已通过' },
      { value: '2', label: '已拒绝' }
    ]
  },
  { key: 'post_id', label: '笔记ID', placeholder: '搜索笔记ID' },
  { key: 'user_display_id', label: '黑小帅号', placeholder: '搜索用户黑小帅号' },
  { key: 'content', label: '内容', placeholder: '搜索评论内容' }
]

const customActions = [
  { key: 'approve', icon: 'passed', title: '审核通过', class: 'btn-success' },
  { key: 'reject', icon: 'unpassed', title: '审核拒绝', class: 'btn-danger' },
  { key: 'delete', icon: 'delete', title: '删除', class: 'btn-outline' }
]

const handleCustomAction = async ({ action, item }) => {
  try {
    if (action === 'approve' || action === 'reject') {
      const response = await fetch(`${apiConfig.baseURL}/admin/comments/${item.id}/audit`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ status: action === 'approve' ? 1 : 2 })
      })
      const result = await response.json()
      if (result.code === 200) {
        showMessage(action === 'approve' ? '审核通过成功' : '审核拒绝成功')
        location.reload()
      } else {
        showMessage(result.message, 'error')
      }
    } else if (action === 'delete') {
      selectedItem.value = item
      showDeleteModal.value = true
    }
  } catch (error) {
    console.error('操作失败:', error)
    showMessage('操作失败', 'error')
  }
}

const handleConfirmDelete = async () => {
  try {
    const response = await fetch(`${apiConfig.baseURL}/admin/comments/${selectedItem.value.id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    })
    const result = await response.json()
    if (result.code === 200) {
      showMessage('删除成功')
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

const toCommentData = (row) => ({
  id: row.id,
  user_id: row.user_display_id || row.user_id,
  user_auto_id: row.author_id || row.user_id,
  username: row.nickname || '匿名用户',
  avatar: row.avatar || getDefaultAvatar(row.user_display_id || row.user_id),
  verified: row.verified || 0,
  content: row.content,
  time: formatTime(row.created_at),
  location: row.user_location,
  likeCount: row.like_count || 0,
  isLiked: false,
  pinned: row.is_pinned == 1,
  status: row.status,
  parent_id: row.parent_id,
  replies: [],
  reply_count: 0,
  isReply: false
})

// 打开预览：待审评论不在前台评论接口的可见范围内，需先注入评论数据再渲染
const openPreview = async (item, event) => {
  try {
    if (!item.post_id) {
      showMessage('该评论所属笔记不存在', 'error')
      return
    }

    previewClickPosition.value = {
      x: event?.clientX || 0,
      y: event?.clientY || 0
    }

    const postResponse = await fetch(`${apiConfig.baseURL}/admin/posts/${item.post_id}`, {
      headers: getAuthHeaders()
    })
    const postResult = await postResponse.json()
    if (postResult.code !== 200) {
      showMessage('获取笔记详情失败: ' + postResult.message, 'error')
      return
    }

    const post = postResult.data

    const injectedComments = [toCommentData(item)]

    commentStore.updateComments(post.id, {
      comments: injectedComments,
      loading: false,
      loaded: true,
      total: post.comment_count || 0,
      hasMore: false,
      currentPage: 1
    })
    commentLikeStore.initCommentsLikeStates(injectedComments)

    previewItem.value = post
    previewCommentId.value = item.id
    previewHighlightWords.value = []
    showPreview.value = true
  } catch (error) {
    console.error('获取评论预览失败:', error)
    showMessage('获取评论预览失败', 'error')
  }
}

const closePreview = () => {
  showPreview.value = false
  previewItem.value = null
  previewCommentId.value = null
  previewHighlightWords.value = []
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
