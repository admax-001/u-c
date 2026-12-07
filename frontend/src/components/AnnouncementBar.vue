<template>
  <Transition name="announcement">
    <aside v-if="announcement" class="site-announcement" :class="{ 'with-sidebar': withSidebar }"
      aria-label="站点公告" role="status">
      <SvgIcon name="notification" width="16" height="16" />
      <p>{{ announcement.content }}</p>
      <button type="button" aria-label="关闭公告" @click="dismiss">
        <SvgIcon name="close" width="16" height="16" />
      </button>
    </aside>
  </Transition>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import SvgIcon from '@/components/SvgIcon.vue'
import { getAnnouncement } from '@/api/system.js'

defineProps({
  withSidebar: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['visibility-change'])
const announcement = ref(null)
const DISMISSED_ANNOUNCEMENT_KEY = 'hxs-dismissed-announcement'

const dismiss = () => {
  localStorage.setItem(DISMISSED_ANNOUNCEMENT_KEY, announcement.value.updated_at)
  announcement.value = null
  emit('visibility-change', false)
}

onMounted(async () => {
  try {
    const response = await getAnnouncement()
    if (!response.success) {
      console.error('加载站点公告失败:', response.message)
      return
    }

    const data = response.data
    if (!data?.is_active || !data.content) return
    if (localStorage.getItem(DISMISSED_ANNOUNCEMENT_KEY) === data.updated_at) return

    announcement.value = data
    emit('visibility-change', true)
  } catch (error) {
    console.error('加载站点公告失败:', error)
  }
})
</script>

<style scoped>
.site-announcement {
  position: fixed;
  top: 72px;
  left: 0;
  z-index: 999;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 36px;
  padding: 6px 16px;
  box-sizing: border-box;
  color: var(--text-color-primary);
  background: var(--bg-color-secondary);
  border-bottom: 1px solid var(--border-color-primary);
}

.site-announcement.with-sidebar {
  left: 228px;
  width: calc(100% - 228px);
}

.site-announcement p {
  flex: 1;
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
}

.site-announcement button {
  display: inline-flex;
  padding: 4px;
  border: 0;
  color: var(--text-color-secondary);
  background: transparent;
  cursor: pointer;
}

.announcement-enter-active,
.announcement-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.announcement-enter-from,
.announcement-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

@media (max-width: 960px) {
  .site-announcement.with-sidebar {
    left: 0;
    width: 100%;
  }
}
</style>
