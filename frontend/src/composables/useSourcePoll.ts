import { ref } from 'vue'

const pendingRoomId = ref<string | null>(null)

export function useSourcePoll() {
  return { pendingRoomId }
}
