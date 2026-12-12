<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { setRoomSource } from '@/services/rooms'
import { useSourcePoll } from '@/composables/useSourcePoll'

const DISPLAY_MS = 30_000
const THANKS_MS = 2_000

type Source = 'search' | 'reddit' | 'discord' | 'friend' | 'ai' | 'other'
const SOURCES: Source[] = ['search', 'reddit', 'discord', 'friend', 'ai', 'other']

const props = defineProps<{ roomId: string }>()

const { t } = useI18n()
const { pendingRoomId } = useSourcePoll()

const visible = ref(true)
const counting = ref(false)
const showOther = ref(false)
const otherText = ref('')
const thanks = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

function close() {
  clearTimeout(timer)
  visible.value = false
}

function onAfterLeave() {
  pendingRoomId.value = null
}

function stopCountdown() {
  clearTimeout(timer)
  counting.value = false
}

async function submit(source: Source, other?: string) {
  stopCountdown()
  thanks.value = true
  timer = setTimeout(close, THANKS_MS)
  await setRoomSource(props.roomId, { source, other }).catch(() => {})
}

function pick(source: Source) {
  if (source === 'other') {
    stopCountdown()
    showOther.value = true
    return
  }
  submit(source)
}

onMounted(() => {
  timer = setTimeout(close, DISPLAY_MS)
  requestAnimationFrame(() => (counting.value = true))
})

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <Transition name="banner" appear @after-leave="onAfterLeave">
    <div
      v-if="visible"
      class="relative flex-none overflow-hidden bg-primary text-bg text-sm font-secondary"
      role="region"
      :aria-label="t('sourcePoll.question')"
    >
      <div class="flex flex-wrap items-center justify-center gap-2 px-10 py-2">
        <template v-if="thanks">
          <span class="font-heading font-bold">{{ t('sourcePoll.thanks') }}</span>
        </template>
        <template v-else-if="showOther">
          <form class="flex items-center gap-2" @submit.prevent="submit('other', otherText)">
            <input
              v-model="otherText"
              maxlength="100"
              autofocus
              :placeholder="t('sourcePoll.otherPlaceholder')"
              class="px-2 py-1 rounded bg-bg text-primary w-56"
            />
            <button type="submit" class="px-3 py-1 rounded-full bg-accent text-bg font-bold">
              {{ t('sourcePoll.send') }}
            </button>
          </form>
        </template>
        <template v-else>
          <span class="font-heading font-bold">{{ t('sourcePoll.question') }}</span>
          <button
            v-for="source in SOURCES"
            :key="source"
            type="button"
            class="px-3 py-1 rounded-full border border-bg/50 hover:bg-bg hover:text-primary transition-colors"
            @click="pick(source)"
          >
            {{ t(`sourcePoll.options.${source}`) }}
          </button>
        </template>
      </div>
      <button
        type="button"
        class="absolute right-2 top-1/2 -translate-y-1/2 px-2 text-lg leading-none opacity-80 hover:opacity-100"
        :aria-label="t('sourcePoll.dismiss')"
        @click="close"
      >
        ×
      </button>
      <div
        v-if="!thanks && !showOther"
        class="absolute bottom-0 left-0 h-0.5 bg-accent countdown"
        :class="{ counting }"
      />
    </div>
  </Transition>
</template>

<style scoped>
.countdown {
  width: 100%;
}
.countdown.counting {
  width: 0;
  transition: width 30s linear;
}
.banner-enter-active,
.banner-leave-active {
  transition:
    opacity 0.3s ease,
    max-height 0.3s ease;
  max-height: 200px;
}
.banner-enter-from,
.banner-leave-to {
  opacity: 0;
  max-height: 0;
}
</style>
