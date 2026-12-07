<template>
  <div class="announcement-settings">
    <section class="settings-card">
      <div class="settings-heading">
        <div>
          <h2>站点公告</h2>
          <p>公告会显示在主站页面顶部，访客可以关闭；修改内容后会再次展示。</p>
        </div>
        <label class="active-toggle">
          <input v-model="form.is_active" type="checkbox" />
          <span>启用公告</span>
        </label>
      </div>

      <label class="content-label" for="announcement-content">公告内容</label>
      <textarea id="announcement-content" v-model="form.content" maxlength="300"
        placeholder="请输入站点公告，最多300字" rows="5" :disabled="loading || saving"></textarea>
      <div class="field-footer">
        <span v-if="error" class="inline-error" role="alert">{{ error }}</span>
        <span class="char-count">{{ form.content.length }}/300</span>
      </div>

      <div class="announcement-preview">
        <span class="preview-label">预览</span>
        <p v-if="form.is_active && form.content.trim()">{{ form.content }}</p>
        <p v-else class="preview-empty">公告已关闭或内容为空</p>
      </div>

      <div class="actions">
        <button type="button" class="save-btn" :disabled="loading || saving" @click="saveAnnouncement">
          {{ saving ? '保存中...' : '保存公告' }}
        </button>
      </div>
    </section>

    <MessageToast v-if="showToast" :message="toastMessage" :type="toastType" @close="showToast = false" />
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { adminApi } from '@/api'
import MessageToast from '@/components/MessageToast.vue'

const form = reactive({
  content: '',
  is_active: false
})
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const showToast = ref(false)
const toastMessage = ref('')
const toastType = ref('success')

const showMessage = (message, type = 'success') => {
  toastMessage.value = message
  toastType.value = type
  showToast.value = true
}

const loadAnnouncement = async () => {
  loading.value = true
  error.value = ''
  try {
    const response = await adminApi.getSiteAnnouncement()
    if (!response.success) {
      error.value = response.message || '公告加载失败'
      return
    }
    form.content = response.data?.content || ''
    form.is_active = response.data?.is_active === true
  } catch (loadError) {
    console.error('加载公告配置失败:', loadError)
    error.value = '公告加载失败，请重试'
  } finally {
    loading.value = false
  }
}

const saveAnnouncement = async () => {
  if (form.is_active && !form.content.trim()) {
    error.value = '启用公告时内容不能为空'
    return
  }

  saving.value = true
  error.value = ''
  try {
    const response = await adminApi.updateSiteAnnouncement({
      content: form.content,
      is_active: form.is_active
    })
    if (!response.success) {
      error.value = response.message || '公告保存失败'
      return
    }
    showMessage(response.message || '公告已保存', 'success')
  } catch (saveError) {
    console.error('保存公告失败:', saveError)
    error.value = '公告保存失败，请重试'
  } finally {
    saving.value = false
  }
}

onMounted(loadAnnouncement)
</script>

<style scoped>
.announcement-settings {
  max-width: 900px;
  margin: 0 auto;
  padding: 24px;
  color: var(--text-color-primary);
}

.settings-card {
  padding: 24px;
  border: 1px solid var(--border-color-primary);
  border-radius: 12px;
  background: var(--bg-color-primary);
}

.settings-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 24px;
}

.settings-heading h2 {
  margin: 0 0 8px;
  font-size: 20px;
}

.settings-heading p {
  margin: 0;
  color: var(--text-color-secondary);
  font-size: 14px;
  line-height: 1.5;
}

.active-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
  cursor: pointer;
}

.content-label {
  display: block;
  margin-bottom: 8px;
  font-size: 14px;
  font-weight: 600;
}

textarea {
  display: block;
  width: 100%;
  min-height: 120px;
  padding: 12px;
  box-sizing: border-box;
  border: 1px solid var(--border-color-primary);
  border-radius: 8px;
  color: var(--text-color-primary);
  background: var(--bg-color-secondary);
  font: inherit;
  resize: vertical;
}

textarea:focus {
  outline: 2px solid var(--primary-color);
  outline-offset: 1px;
}

.field-footer {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  min-height: 24px;
  margin-top: 6px;
  font-size: 12px;
}

.inline-error {
  color: var(--error-color, #c62828);
}

.char-count,
.preview-label,
.preview-empty {
  color: var(--text-color-secondary);
}

.announcement-preview {
  margin-top: 20px;
  padding: 14px;
  border: 1px dashed var(--border-color-primary);
  border-radius: 8px;
}

.announcement-preview p {
  margin: 8px 0 0;
  line-height: 1.5;
  white-space: pre-wrap;
}

.announcement-preview .preview-empty {
  font-size: 13px;
}

.actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 20px;
}

.save-btn {
  border: 0;
  border-radius: 6px;
  padding: 10px 20px;
  color: var(--button-text-color);
  background: var(--primary-color);
  cursor: pointer;
}

.save-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 600px) {
  .announcement-settings {
    padding: 12px;
  }

  .settings-card {
    padding: 16px;
  }

  .settings-heading {
    flex-direction: column;
  }
}
</style>
