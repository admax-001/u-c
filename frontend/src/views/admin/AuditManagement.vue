<template>
  <CrudTable
    title="审核记录"
    entity-name="审核记录"
    api-endpoint="/admin/audit"
    :columns="columns"
    :form-fields="[]"
    :search-fields="searchFields"
    :show-create-button="false"
    :show-edit-button="false"
    :show-delete-button="false"
  />
</template>

<script setup>
import CrudTable from './components/CrudTable.vue'

const columns = [
  { key: 'id', label: 'ID', sortable: true },
  {
    key: 'type',
    label: '审核类型',
    type: 'mapped',
    map: { 1: '用户', 2: '官方认证', 3: '笔记', 4: '评论' }
  },
  { key: 'target_id', label: '目标 ID' },
  {
    key: 'source',
    label: '来源',
    type: 'mapped',
    map: { 1: '发布自检', 2: '用户举报', 3: '定时巡检' }
  },
  { key: 'remark', label: '审核备注', type: 'content' },
  {
    key: 'status',
    label: '审核状态',
    type: 'status',
    statusMap: {
      0: { text: '待审核', class: 'status-pending' },
      1: { text: '已通过', class: 'status-approved' },
      2: { text: '已拒绝', class: 'status-rejected' }
    }
  },
  { key: 'admin_nickname', label: '审核管理员' },
  { key: 'created_at', label: '创建时间', type: 'date', sortable: true },
  { key: 'audit_time', label: '审核时间', type: 'date' }
]

const searchFields = [
  {
    key: 'type',
    label: '审核类型',
    type: 'select',
    options: [
      { value: '', label: '全部类型' },
      { value: '1', label: '用户' },
      { value: '2', label: '官方认证' },
      { value: '3', label: '笔记' },
      { value: '4', label: '评论' }
    ]
  },
  {
    key: 'status',
    label: '审核状态',
    type: 'select',
    options: [
      { value: '', label: '全部状态' },
      { value: '0', label: '待审核' },
      { value: '1', label: '已通过' },
      { value: '2', label: '已拒绝' }
    ]
  }
]
</script>
