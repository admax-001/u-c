<template>
  <CrudTable title="评论管理" entity-name="评论" api-endpoint="/admin/comments" :columns="columns" :form-fields="formFields"
    :search-fields="searchFields" :show-create-button="false" />
</template>

<script setup>
import CrudTable from '@/views/admin/components/CrudTable.vue'

const columns = [
  { key: 'id', label: 'ID', type: 'comment-link', sortable: true },
  { key: 'content', label: '内容', type: 'content', sortable: false },
  { key: 'user_id', label: '评论者ID', sortable: false },
  { key: 'user_display_id', label: '评论者黑小帅号', type: 'user-link', sortable: false },
  { key: 'post_id', label: '笔记ID', sortable: false },
  { key: 'created_at', label: '评论时间', type: 'date', sortable: true }
]

const formFields = [
  { key: 'post_id', label: '笔记ID', type: 'number', required: true, placeholder: '请输入笔记ID' },
  { key: 'content', label: '评论内容', type: 'textarea', required: true, placeholder: '请输入评论内容' },
]

const searchFields = [
  { key: 'post_id', label: '笔记ID', placeholder: '搜索笔记ID' },
  { key: 'user_display_id', label: '黑小帅号', placeholder: '搜索用户黑小帅号' },
  { key: 'content', label: '内容', placeholder: '搜索评论内容' }
]
</script>