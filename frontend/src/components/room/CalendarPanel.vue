<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoomStore } from '@/stores/room'
import { useToast } from '@/composables/useToast'
import { useWeekPicker } from '@/composables/useWeekPicker'
import MiniCalendar from './MiniCalendar.vue'
import CombinedCalendar from './CombinedCalendar.vue'
import {
  type DayKey,
  type WeeklyAvailability,
  DAY_KEYS,
  DAY_I18N_KEYS,
  availabilityToGrid,
  gridToAvailability,
  dateToDayKey,
  formatDateKey,
} from '@/utils/availability'
import {
  convertUserDayToLocalGrid,
  convertLocalGridToUserTz,
  formatLocalSlotTime,
} from '@/utils/timezone'

const props = defineProps<{
  initialTab?: 'weekly' | 'overrides' | 'combined'
}>()

const emit = defineEmits<{ 'update:tab': [tab: Tab] }>()

const { t } = useI18n()
const room = useRoomStore()
const toast = useToast()

type Tab = 'weekly' | 'overrides' | 'combined'
const activeTab = ref<Tab>(props.initialTab ?? 'weekly')
const showInfo = ref(false)

watch(
  () => props.initialTab,
  (val) => {
    if (val) activeTab.value = val
  },
)

watch(activeTab, (val) => {
  emit('update:tab', val)
})

// === Weekly mode ===
// Room time window converted to the viewer's local timezone
const localWindow = computed(() => room.localTimeWindow)
const slotCount = computed(() => localWindow.value.totalSlots)
const startHour = computed(() => room.timeRange.startHour)
const endHour = computed(() => room.timeRange.endHour)

// Room's default availability converted to local tz — used to grey out slots outside allowed hours/days
const defaultGrids = computed(() => {
  const roomTz = room.room.timezone
  const viewerTz = room.browserTimezone
  const da = room.room.defaultAvailability
  return Object.fromEntries(
    DAY_KEYS.map((d) => [
      d,
      convertUserDayToLocalGrid(da, roomTz, viewerTz, new Date(), d, localWindow.value),
    ]),
  ) as Record<DayKey, boolean[]>
})

// Current user's weekly availability converted to local tz — the paintable grid
const weeklyGrids = computed(() => {
  const user = room.currentUser
  const empty = new Array(slotCount.value).fill(false) as boolean[]
  if (!user)
    return Object.fromEntries(DAY_KEYS.map((d) => [d, [...empty]])) as Record<DayKey, boolean[]>
  const userTz = user.timezone
  const viewerTz = room.browserTimezone
  return Object.fromEntries(
    DAY_KEYS.map((d) => [
      d,
      convertUserDayToLocalGrid(
        user.weeklyAvailability,
        userTz,
        viewerTz,
        new Date(),
        d,
        localWindow.value,
      ),
    ]),
  ) as Record<DayKey, boolean[]>
})

// === Override mode ===
const {
  selectedWeekStart,
  calendarExpanded,
  weekDates: overrideWeekDates,
  weekMonthLabel: overrideMonthLabel,
  onDateSelected,
  toggleCalendar,
  prevWeek,
  nextWeek,
} = useWeekPicker()

// Date strings (YYYY-MM-DD) of days that have overrides — shown as dots in the mini calendar
const overrideDates = computed(() => {
  const user = room.currentUser
  if (!user) return []
  return user.overrides.map((o) => formatDateKey(o.date))
})

// Each cell tracks: base (weekly), effective (after overrides), overridden (differs from base)
type OverrideCell = { base: boolean; effective: boolean; overridden: boolean }

// Merges user's weekly grid with any block/unblock overrides for each day of the selected week
const overrideWeekGrids = computed(() => {
  if (!room.currentUser) return null
  const grids: Record<number, OverrideCell[]> = {}
  for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
    const date = overrideWeekDates.value[dayIdx]!
    const dayKey = dateToDayKey(date)
    const baseGrid = availabilityToGrid(
      room.currentUser.weeklyAvailability[dayKey] ?? [],
      startHour.value,
      endHour.value,
    )
    const dateStr = formatDateKey(date)
    const override = room.currentUser.overrides.find((o) => formatDateKey(o.date) === dateStr)
    if (!override) {
      grids[dayIdx] = baseGrid.map((on) => ({ base: on, effective: on, overridden: false }))
    } else {
      const overrideSlots = availabilityToGrid(
        override.availability,
        startHour.value,
        endHour.value,
      )
      grids[dayIdx] = baseGrid.map((base, i) => {
        if (override.type === 'block') {
          return {
            base,
            effective: base && !overrideSlots[i],
            overridden: base && !!overrideSlots[i],
          }
        }
        return {
          base,
          effective: base || !!overrideSlots[i],
          overridden: !base && !!overrideSlots[i],
        }
      })
    }
  }
  return grids
})

// === Paint logic (click-and-drag to toggle slots) ===
type PaintMode = 'paint' | 'erase' | null
const painting = ref<PaintMode>(null)
// Track the rectangular drag selection: start corner + current corner
const dragStartSlot = ref(-1)
const dragCurrentSlot = ref(-1)
const dragStartDay = ref(-1)
const dragCurrentDay = ref(-1)
watch(
  () => room.saveError,
  (val) => {
    if (!val) return
    toast.show(t('room.saveError'), 'error')
    room.saveError = false
  },
)

function onPointerDown(e: PointerEvent) {
  const el = (e.target as HTMLElement).closest('[data-slot]') as HTMLElement | null
  if (!el) return

  const slotIdx = parseInt(el.dataset.slot!, 10)
  const dayIdx = parseInt(el.dataset.day!, 10)
  if (isNaN(dayIdx)) return
  if (!isDefaultSlot(dayIdx, slotIdx)) return
  ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  dragStartSlot.value = slotIdx
  dragCurrentSlot.value = slotIdx
  dragStartDay.value = dayIdx
  dragCurrentDay.value = dayIdx

  if (activeTab.value === 'weekly') {
    const day = DAY_KEYS[dayIdx]!
    painting.value = weeklyGrids.value[day][slotIdx] ? 'erase' : 'paint'
  } else {
    if (!overrideWeekGrids.value) return
    const cell = overrideWeekGrids.value[dayIdx]![slotIdx]!
    painting.value = cell.effective ? 'erase' : 'paint'
  }
}

function onPointerMove(e: PointerEvent) {
  if (painting.value === null) return
  const el = document.elementFromPoint(e.clientX, e.clientY)
  if (!el) return
  const slot = (el as HTMLElement).closest('[data-slot]') as HTMLElement | null
  if (!slot) return
  dragCurrentSlot.value = parseInt(slot.dataset.slot!, 10)
  if (slot.dataset.day != null) {
    dragCurrentDay.value = parseInt(slot.dataset.day, 10)
  }
}

function onPointerUp() {
  if (painting.value === null) return

  if (activeTab.value === 'weekly') {
    commitWeeklyPaint()
  } else {
    commitOverridePaint()
  }

  toast.show(t('room.saved'), 'success')
  painting.value = null
  dragStartSlot.value = -1
  dragCurrentSlot.value = -1
  dragStartDay.value = -1
  dragCurrentDay.value = -1
}

// Apply the drag selection to the weekly grid and convert back to the user's tz before saving
function commitWeeklyPaint() {
  const minDay = Math.min(dragStartDay.value, dragCurrentDay.value)
  const maxDay = Math.max(dragStartDay.value, dragCurrentDay.value)
  const minSlot = Math.min(dragStartSlot.value, dragCurrentSlot.value)
  const maxSlot = Math.max(dragStartSlot.value, dragCurrentSlot.value)
  const value = painting.value === 'paint'

  const edits: Record<number, boolean[]> = {}
  for (let d = minDay; d <= maxDay; d++) {
    const grid = [...weeklyGrids.value[DAY_KEYS[d]!]]
    for (let s = minSlot; s <= maxSlot; s++) {
      grid[s] = value
    }
    edits[d] = grid
  }
  saveWeeklyGrids(edits)
}

function weeklyDayAllAvailable(dayIdx: number) {
  const grid = weeklyGrids.value[DAY_KEYS[dayIdx]!]
  const relevant = grid.filter((_, i) => isDefaultSlot(dayIdx, i))
  return relevant.length > 0 && relevant.every(Boolean)
}

function onWeeklyDayHeaderClick(dayIdx: number) {
  if (!room.currentUser) return
  const value = !weeklyDayAllAvailable(dayIdx)
  const grid = weeklyGrids.value[DAY_KEYS[dayIdx]!].map((on, i) =>
    isDefaultSlot(dayIdx, i) ? value : on,
  )
  saveWeeklyGrids({ [dayIdx]: grid })
  toast.show(t('room.saved'), 'success')
}

// Convert edited local grids back to the user's tz and save
function saveWeeklyGrids(edits: Record<number, boolean[]>) {
  const user = room.currentUser
  if (!user) return
  const userTz = user.timezone
  const viewerTz = room.browserTimezone
  const updated: WeeklyAvailability = { ...user.weeklyAvailability }

  for (const [d, grid] of Object.entries(edits)) {
    const day = DAY_KEYS[Number(d)]!

    // Convert local grid back to user's timezone (may split across day boundaries)
    const converted = convertLocalGridToUserTz(
      grid,
      localWindow.value,
      new Date(),
      day,
      viewerTz,
      userTz,
    )
    for (const { dayKey, selections } of converted) {
      if (localWindow.value.wraps) {
        // A wrapped window splits one display column across two stored day-keys.
        // Only overwrite the slot range that belongs to this column; preserve the rest.
        const isCurrentDay = dayKey === day
        const slotStart = isCurrentDay ? 0 : 48 - localWindow.value.bottomSlots
        const slotEnd = isCurrentDay ? localWindow.value.topSlots : 48
        const fullGrid = availabilityToGrid(updated[dayKey] ?? [], 0, 24)
        const newGrid = availabilityToGrid(selections, 0, 24)
        for (let i = slotStart; i < slotEnd; i++) {
          fullGrid[i] = newGrid[i]!
        }
        updated[dayKey] = gridToAvailability(fullGrid, 0)
      } else {
        updated[dayKey] = selections
      }
    }
  }
  room.saveWeeklyAvailability(updated)
}

// Diff the painted effective grid against the base weekly grid to produce block/unblock overrides
function commitOverridePaint() {
  const user = room.currentUser
  if (!user || !overrideWeekGrids.value) return

  const minDay = Math.min(dragStartDay.value, dragCurrentDay.value)
  const maxDay = Math.max(dragStartDay.value, dragCurrentDay.value)
  const minSlot = Math.min(dragStartSlot.value, dragCurrentSlot.value)
  const maxSlot = Math.max(dragStartSlot.value, dragCurrentSlot.value)

  // Remove existing overrides for painted dates — they'll be rebuilt below
  const paintedDateStrs = new Set(
    Array.from({ length: maxDay - minDay + 1 }, (_, i) =>
      formatDateKey(overrideWeekDates.value[minDay + i]!),
    ),
  )
  const newOverrides = user.overrides.filter((o) => !paintedDateStrs.has(formatDateKey(o.date)))

  for (let d = minDay; d <= maxDay; d++) {
    const date = overrideWeekDates.value[d]!
    const dayKey = dateToDayKey(date)
    const baseGrid = availabilityToGrid(
      user.weeklyAvailability[dayKey] ?? [],
      startHour.value,
      endHour.value,
    )
    const effectiveGrid = overrideWeekGrids.value[d]!.map((c) => c.effective)
    for (let s = minSlot; s <= maxSlot; s++) {
      effectiveGrid[s] = painting.value === 'paint'
    }

    // Compare effective vs base to determine what was blocked or unblocked
    const blocked: boolean[] = []
    const unblocked: boolean[] = []
    for (let i = 0; i < effectiveGrid.length; i++) {
      blocked.push(!!baseGrid[i] && !effectiveGrid[i])
      unblocked.push(!baseGrid[i] && !!effectiveGrid[i])
    }

    if (blocked.some(Boolean)) {
      newOverrides.push({
        date: date,
        type: 'block',
        availability: gridToAvailability(blocked, startHour.value),
      })
    }
    if (unblocked.some(Boolean)) {
      newOverrides.push({
        date: date,
        type: 'unblock',
        availability: gridToAvailability(unblocked, startHour.value),
      })
    }
  }

  room.saveOverrides(newOverrides)
}

// Whether every allowed slot in a day is available/unavailable/mixed, for the day-header click cycle
function overrideDayState(dayIdx: number): 'available' | 'unavailable' | 'mixed' {
  if (!overrideWeekGrids.value) return 'mixed'
  const cells = overrideWeekGrids.value[dayIdx]!
  const relevant = cells.filter((_, i) => isDefaultSlot(dayIdx, i))
  if (relevant.length === 0) return 'mixed'
  if (relevant.every((c) => c.effective)) return 'available'
  if (relevant.every((c) => !c.effective)) return 'unavailable'
  return 'mixed'
}

// Sets or clears the override for every allowed slot of a single day (used by the day-header click cycle)
function commitWholeDayOverride(dayIdx: number, target: 'available' | 'unavailable' | 'clear') {
  const user = room.currentUser
  if (!user) return
  const date = overrideWeekDates.value[dayIdx]!
  const dateStr = formatDateKey(date)
  const newOverrides = user.overrides.filter((o) => formatDateKey(o.date) !== dateStr)

  if (target !== 'clear') {
    const dayKey = dateToDayKey(date)
    const baseGrid = availabilityToGrid(
      user.weeklyAvailability[dayKey] ?? [],
      startHour.value,
      endHour.value,
    )
    const effectiveGrid = baseGrid.map((_, i) =>
      target === 'available' ? isDefaultSlot(dayIdx, i) : false,
    )

    const blocked: boolean[] = []
    const unblocked: boolean[] = []
    for (let i = 0; i < effectiveGrid.length; i++) {
      blocked.push(!!baseGrid[i] && !effectiveGrid[i] && isDefaultSlot(dayIdx, i))
      unblocked.push(!baseGrid[i] && !!effectiveGrid[i] && isDefaultSlot(dayIdx, i))
    }

    if (blocked.some(Boolean)) {
      newOverrides.push({
        date,
        type: 'block',
        availability: gridToAvailability(blocked, startHour.value),
      })
    }
    if (unblocked.some(Boolean)) {
      newOverrides.push({
        date,
        type: 'unblock',
        availability: gridToAvailability(unblocked, startHour.value),
      })
    }
  }

  room.saveOverrides(newOverrides)
  toast.show(t('room.saved'), 'success')
}

// Cycles a whole day through: all-available -> all-unavailable -> cleared (back to base weekly availability)
function onOverrideDayHeaderClick(dayIdx: number) {
  const state = overrideDayState(dayIdx)
  const next =
    state === 'available' ? 'unavailable' : state === 'unavailable' ? 'clear' : 'available'
  commitWholeDayOverride(dayIdx, next)
}

// Check if a cell is inside the current drag rectangle
function isInWeeklyDragRange(dayIdx: number, slotIdx: number) {
  if (painting.value === null || dragStartDay.value < 0) return false
  const minDay = Math.min(dragStartDay.value, dragCurrentDay.value)
  const maxDay = Math.max(dragStartDay.value, dragCurrentDay.value)
  const minSlot = Math.min(dragStartSlot.value, dragCurrentSlot.value)
  const maxSlot = Math.max(dragStartSlot.value, dragCurrentSlot.value)
  return dayIdx >= minDay && dayIdx <= maxDay && slotIdx >= minSlot && slotIdx <= maxSlot
}

// Whether this slot falls within the room's allowed hours for that day
function isDefaultSlot(dayIdx: number, slotIdx: number) {
  const day = DAY_KEYS[dayIdx]!
  return !!defaultGrids.value[day][slotIdx]
}

// Returns the CSS class for a weekly slot: greyed if outside default, accent if available, or drag preview
function weeklySlotClass(dayIdx: number, slotIdx: number) {
  if (!isDefaultSlot(dayIdx, slotIdx)) return 'bg-secondary/5 opacity-30'
  const day = DAY_KEYS[dayIdx]!
  const on = weeklyGrids.value[day][slotIdx]
  if (isInWeeklyDragRange(dayIdx, slotIdx)) {
    return painting.value === 'paint' ? 'bg-accent/50' : 'bg-secondary/20'
  }
  return on ? 'bg-accent' : 'bg-secondary/10'
}

// Returns CSS class for override slots: greyed if outside default, red/green for block/unblock
function overrideSlotClass(dayIdx: number, slotIdx: number) {
  if (!isDefaultSlot(dayIdx, slotIdx)) return 'bg-secondary/5 opacity-30'
  if (!overrideWeekGrids.value) return 'bg-secondary/10'
  const cell = overrideWeekGrids.value[dayIdx]?.[slotIdx]
  if (!cell) return 'bg-secondary/10'
  const inRange = isInWeeklyDragRange(dayIdx, slotIdx)

  if (inRange) {
    return painting.value === 'paint' ? 'bg-green-400/40' : 'bg-red-400/40'
  }
  if (cell.overridden && !cell.effective) return 'bg-red-400/60'
  if (cell.overridden && cell.effective) return 'bg-green-400/60'
  if (cell.effective) return 'bg-accent'
  return 'bg-secondary/10'
}

watch(activeTab, () => {
  showInfo.value = false
})
</script>

<template>
  <div class="h-full overflow-y-auto p-2 pb-15 lg:pb-0">
    <!-- Tabs -->
    <div class="flex gap-2 mb-1 sticky top-0 z-10 bg-bg pt-0.5 pb-1">
      <button
        v-for="tab in ['weekly', 'overrides', 'combined'] as Tab[]"
        :key="tab"
        class="flex-1 py-2 rounded-lg font-heading font-bold text-sm transition-colors cursor-pointer"
        :class="
          activeTab === tab
            ? 'bg-accent text-bg'
            : 'bg-secondary/20 text-secondary hover:bg-secondary/30'
        "
        @click="activeTab = tab"
      >
        {{
          t(
            tab === 'weekly'
              ? 'room.tabWeekly'
              : tab === 'overrides'
                ? 'room.tabOverrides'
                : 'room.tabCombined',
          )
        }}
      </button>
    </div>

    <!-- Subtitle + info -->
    <div class="flex items-center gap-1.5 mb-1 px-1 justify-between">
      <p class="text-md text-primary font-bold font-heading">
        {{
          t(
            activeTab === 'weekly'
              ? 'room.weeklySubtitle'
              : activeTab === 'overrides'
                ? 'room.overridesSubtitle'
                : 'room.combinedSubtitle',
          )
        }}
      </p>
      <button
        class="shrink-0 text-xl font-heading rounded-full h-7 w-7 pb-1 flex items-center justify-center text-secondary hover:text-secondary hover:bg-secondary/15 transition-colors cursor-pointer font-bold border border-secondary"
        @click="showInfo = !showInfo"
      >
        ?
      </button>
    </div>

    <!-- Info tooltip -->
    <Transition name="info">
      <div
        v-if="showInfo"
        class="mx-1 mb-2 px-3 py-3 rounded-lg bg-secondary/10 text-md text-secondary/80 font-heading leading-relaxed"
      >
        {{
          t(
            activeTab === 'weekly'
              ? 'room.weeklyInfo'
              : activeTab === 'overrides'
                ? 'room.overridesInfo'
                : 'room.combinedInfo',
          )
        }}
      </div>
    </Transition>

    <!-- Weekly mode: 7-day table -->
    <template v-if="activeTab === 'weekly'">
      <div class="select-none mr-5 lg:mr-0">
        <div class="grid gap-x-0.5 gap-y-px" style="grid-template-columns: 2.5rem repeat(7, 1fr)">
          <!-- Day headers -->
          <div />
          <button
            v-for="(day, dayIdx) in DAY_KEYS"
            :key="day"
            class="text-center text-xs font-heading font-bold pb-1 rounded cursor-pointer text-secondary hover:bg-secondary/15 transition-colors"
            @click="onWeeklyDayHeaderClick(dayIdx)"
          >
            {{ t(DAY_I18N_KEYS[day]) }}
          </button>

          <!-- Time slot rows -->
          <template v-for="i in slotCount" :key="i - 1">
            <!-- Gap separator for cross-midnight wrapping -->
            <div
              v-if="localWindow.wraps && i - 1 === localWindow.topSlots"
              class="col-span-full text-center text-xs text-secondary font-heading py-1.5 bg-secondary rounded"
            >
              {{ t('room.noSessionHours') }}
            </div>
            <div
              class="text-right pr-1 text-xs text-secondary font-heading flex items-center justify-end leading-none"
            >
              <span v-if="(i - 1) % 2 === 0">{{ formatLocalSlotTime(i - 1, localWindow) }}</span>
            </div>
            <div
              v-for="(day, dayIdx) in DAY_KEYS"
              :key="day"
              :data-day="dayIdx"
              :data-slot="i - 1"
              name="slot"
              class="rounded-sm transition-colors duration-75 min-h-6"
              style="touch-action: none"
              :class="weeklySlotClass(dayIdx, i - 1)"
              @pointerdown="onPointerDown"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerUp"
            />
          </template>
        </div>
      </div>
    </template>

    <!-- Override mode -->
    <template v-else-if="activeTab === 'overrides'">
      <!-- Collapsible calendar -->
      <div v-if="!calendarExpanded" class="mb-2">
        <button
          class="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-secondary/10 hover:bg-secondary/15 transition-colors cursor-pointer"
          @click="toggleCalendar"
        >
          <span class="text-sm font-heading font-bold text-primary capitalize">
            {{ overrideMonthLabel }}
          </span>
          <VIcon name="fa-chevron-down" scale="0.7" class="text-secondary" />
        </button>
      </div>

      <div v-if="calendarExpanded" class="mb-2">
        <MiniCalendar
          :model-value="selectedWeekStart"
          :override-dates="overrideDates"
          :highlight-week="selectedWeekStart"
          @update:model-value="onDateSelected"
        />
      </div>

      <!-- Override grid (7-day week) -->
      <template v-if="overrideWeekGrids">
        <div class="select-none mr-1 lg:mr-0">
          <div
            class="grid gap-x-0.5 gap-y-px"
            style="grid-template-columns: 2.5rem repeat(7, 1fr) 1.25rem"
          >
            <!-- Day headers -->
            <div />
            <button
              v-for="(day, dayIdx) in DAY_KEYS"
              :key="day"
              class="text-center text-xs font-heading font-bold pb-1 rounded cursor-pointer text-secondary hover:bg-secondary/15 transition-colors"
              @click="onOverrideDayHeaderClick(dayIdx)"
            >
              {{ t(DAY_I18N_KEYS[day]) }}
            </button>
            <div class="pointer-events-none" />

            <!-- Date numbers with prev/next arrows -->
            <button
              class="flex items-center justify-center cursor-pointer text-secondary/60 hover:text-primary transition-colors"
              aria-label="Previous week"
              @click="prevWeek"
            >
              <VIcon name="fa-chevron-left" scale="0.8" />
            </button>
            <button
              v-for="(date, idx) in overrideWeekDates"
              :key="'od' + idx"
              class="flex items-center justify-center text-xs font-heading font-bold pb-1 rounded cursor-pointer hover:bg-secondary/15 transition-colors"
              :class="
                formatDateKey(date) === formatDateKey(new Date())
                  ? 'bg-primary/20 text-primary'
                  : 'text-secondary/60'
              "
              @click="onOverrideDayHeaderClick(idx)"
            >
              {{ date.getDate() }}
            </button>
            <button
              class="flex items-center justify-end cursor-pointer text-secondary/60 hover:text-primary transition-colors"
              aria-label="Next week"
              @click="nextWeek"
            >
              <VIcon name="fa-chevron-right" scale="0.8" />
            </button>

            <!-- Time slot rows -->
            <template v-for="i in slotCount" :key="i - 1">
              <div
                v-if="localWindow.wraps && i - 1 === localWindow.topSlots"
                class="col-span-full text-center text-xs text-secondary/50 font-heading py-1.5 bg-secondary/5 rounded"
              >
                {{ t('room.noSessionHours') }}
              </div>
              <div
                class="text-right pr-1 text-xs text-secondary font-heading flex items-center justify-end leading-none"
              >
                <span v-if="(i - 1) % 2 === 0">{{ formatLocalSlotTime(i - 1, localWindow) }}</span>
              </div>
              <div
                v-for="(day, dayIdx) in DAY_KEYS"
                :key="day"
                :data-day="dayIdx"
                :data-slot="i - 1"
                class="rounded-sm transition-colors duration-75 min-h-6"
                style="touch-action: none"
                :class="overrideSlotClass(dayIdx, i - 1)"
                @pointerdown="onPointerDown"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp"
                @pointercancel="onPointerUp"
              />
              <div class="pointer-events-none" />
            </template>
          </div>
        </div>
      </template>
    </template>

    <!-- Combined mode -->
    <template v-else-if="activeTab === 'combined'">
      <CombinedCalendar />
    </template>
  </div>
</template>

<style scoped>
.info-enter-active,
.info-leave-active {
  transition: all 0.2s ease;
}
.info-enter-from,
.info-leave-to {
  opacity: 0;
  max-height: 0;
  margin-bottom: 0;
  padding-top: 0;
  padding-bottom: 0;
  overflow: hidden;
}
.info-enter-to,
.info-leave-from {
  max-height: 100px;
  overflow: hidden;
}
</style>
