<template>
  <CrudTable title="管理员管理" entity-name="管理员" api-endpoint="/admin/admins" :columns="columns" :form-fields="formFields"
    :search-fields="searchFields" :show-create-button="false" :show-edit-button="false" :show-delete-button="false" />
</template>

<script setup>
import CrudTable from '@/views/admin/components/CrudTable.vue'

const columns = [
  { key: 'username', label: '账号', sortable: false },
  { key: 'role', label: '权限', sortable: false },
  { key: 'created_at', label: '创建时间', type: 'date', sortable: true }
]

const formFields = []

const searchFields = [
  { key: 'username', label: '账号', placeholder: '搜索账号' }
]
</script>