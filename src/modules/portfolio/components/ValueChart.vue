<template>
  <div class="relative h-full w-full">
    <Line
      :data="chartData"
      :options="chartOptions"
      :plugins="plugins"
      :destroy-delay="CHART_DESTROY_DELAY_MS"
    />
    <div
      v-if="tip"
      data-testid="value-chart-tooltip"
      class="pointer-events-none absolute z-10 flex -translate-y-1/2 items-center"
      :class="{ '-translate-x-full flex-row-reverse': tip.flip }"
      :style="{ left: `${tip.left}px`, top: `${tip.top}px` }"
    >
      <span
        class="size-0 border-y-[6px] border-y-transparent"
        :class="
          tip.flip
            ? 'border-l-8 border-l-background-info'
            : 'border-r-8 border-r-background-info'
        "
      />
      <div
        class="flex min-w-[105px] flex-col gap-2 whitespace-nowrap rounded-8 bg-background-info px-2 py-1 text-text-xs text-text-inverted"
      >
        <span>{{ tip.title }}</span>
        <span class="font-bold">{{ tip.value }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Line } from 'vue-chartjs'
import {
  Chart,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Tooltip,
  Filler,
  type ChartData,
  type ChartOptions,
  type Plugin,
} from 'chart.js'
import { useCurrency } from '@/composables/useCurrency'
import type { ValuePoint } from '../composables/usePortfolioValueHistory'

const props = defineProps<{
  data: ValuePoint[]
  tone: 'success' | 'error'
}>()

Chart.register(
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Tooltip,
  Filler,
)

// Same teardown guard as ChartPrice (APP-MEW-WEB-1FZ / 1NE): the period
// switch unmounts the chart while vue-chartjs still has an update queued.
const CHART_DESTROY_DELAY_MS = 300

/**
 * Canvas can't resolve `var(--color-*)`, so these mirror the semantic tokens
 * as literals. Keep in sync with `main.css`.
 */
const TONE_RGB = {
  success: '1,160,140', // background/success #01a08c
  error: '228,12,88', // background/error #e40c58
}
const GRID_COLOR = '#d6d6d6' // border/strong
const LABEL_COLOR = '#575757' // text/subtle
const FONT = { family: "'DM Sans', sans-serif", size: 12 }

const { locale } = useI18n()
const { formatFiat, formatFiatCompact, rate, currencySymbol } = useCurrency()

const labels = computed(() => props.data.map(d => d.timestamp))
const values = computed(() => props.data.map(d => d.value))
const rgb = computed(() => TONE_RGB[props.tone])

// Axis granularity follows the span of the data: hours for a day, weekdays
// for a week, dates for a month, months for a year, month + year beyond.
const span = computed(() => {
  const ts = labels.value
  return ts.length ? ts[ts.length - 1] - ts[0] : 0
})
const DAY = 86_400_000
const xLabelFormat = computed<Intl.DateTimeFormatOptions>(() => {
  if (span.value <= 1.5 * DAY) return { hour: 'numeric' }
  if (span.value <= 8 * DAY) return { weekday: 'short' }
  if (span.value <= 45 * DAY) return { month: 'short', day: 'numeric' }
  if (span.value <= 400 * DAY) return { month: 'short' }
  return { month: 'short', year: 'numeric' }
})
const tooltipDateFormat = computed<Intl.DateTimeFormatOptions>(() =>
  span.value <= 8 * DAY
    ? { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', year: 'numeric' },
)

const xFormatter = computed(
  () => new Intl.DateTimeFormat(locale.value, xLabelFormat.value),
)
const tooltipFormatter = computed(
  () => new Intl.DateTimeFormat(locale.value, tooltipDateFormat.value),
)
const xLabel = (index: number) => xFormatter.value.format(labels.value[index])

// Tick only where the label changes (first point of each hour/day/month), so
// labels sit on real boundaries; Chart.js autoSkip thins them to fit.
const boundaryTicks = computed(() => {
  const ticks: number[] = []
  let previous = labels.value.length ? xLabel(0) : ''
  for (let i = 1; i < labels.value.length; i++) {
    const label = xLabel(i)
    if (label !== previous) ticks.push(i)
    previous = label
  }
  return ticks
})

const tip = ref<{
  left: number
  top: number
  flip: boolean
  title: string
  value: string
} | null>(null)
const TIP_GAP = 11
const TIP_EST_WIDTH = 140

const plugins: Plugin<'line'>[] = [
  {
    id: 'ignoreDetachedEvents',
    beforeEvent: chart => chart.attached,
  },
  {
    // Dotted grid across the full card width, under the y labels too.
    id: 'fullWidthGrid',
    beforeDatasetsDraw: chart => {
      const { ctx, width, scales } = chart
      ctx.save()
      ctx.setLineDash([2, 3])
      ctx.lineWidth = 1
      ctx.strokeStyle = GRID_COLOR
      for (const tick of scales.y.ticks) {
        const y = Math.round(scales.y.getPixelForValue(tick.value)) + 0.5
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(width, y)
        ctx.stroke()
      }
      ctx.restore()
    },
  },
  {
    id: 'hoverLine',
    afterDatasetsDraw: chart => {
      if (!chart.tooltip?.opacity) return
      const { ctx, chartArea } = chart
      const x = Math.round(chart.tooltip.caretX) + 0.5
      ctx.save()
      ctx.lineWidth = 1
      ctx.strokeStyle = GRID_COLOR
      ctx.beginPath()
      ctx.moveTo(x, chartArea.top)
      ctx.lineTo(x, chartArea.bottom)
      ctx.stroke()
      ctx.restore()
    },
  },
]

const chartData = computed<ChartData<'line'>>(() => {
  const color = `rgb(${rgb.value})`
  const last = values.value.length - 1
  return {
    labels: labels.value,
    datasets: [
      {
        data: values.value,
        borderColor: color,
        borderWidth: 1.5,
        tension: 0,
        fill: true,
        clip: 8,
        pointRadius: ctx => (ctx.dataIndex === last ? 3 : 0),
        pointBackgroundColor: color,
        pointBorderWidth: 0,
        pointHoverRadius: 3,
        pointHoverBackgroundColor: color,
        pointHoverBorderWidth: 10,
        pointHoverBorderColor: `rgba(${rgb.value},0.2)`,
        backgroundColor: ({ chart }) => {
          const { ctx, chartArea } = chart
          if (!chartArea) return 'transparent'
          const gradient = ctx.createLinearGradient(
            0,
            chartArea.top,
            0,
            chartArea.bottom,
          )
          gradient.addColorStop(0, `rgba(${rgb.value},0.12)`)
          gradient.addColorStop(1, `rgba(${rgb.value},0)`)
          return gradient
        },
      },
    ],
  }
})

const chartOptions = computed<ChartOptions<'line'>>(() => {
  // Re-render when the currency or locale changes; the callbacks read them lazily.
  void rate.value
  void currencySymbol.value
  void locale.value
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    layout: { padding: { right: 16 } },
    plugins: {
      tooltip: {
        enabled: false,
        external: ({ chart, tooltip }) => {
          const index = tooltip.dataPoints?.[0]?.dataIndex
          if (!tooltip.opacity || index == null) {
            tip.value = null
            return
          }
          const flip =
            tooltip.caretX + TIP_GAP + TIP_EST_WIDTH > chart.width &&
            tooltip.caretX > chart.width / 2
          tip.value = {
            left: tooltip.caretX + (flip ? -TIP_GAP : TIP_GAP),
            top: tooltip.caretY,
            flip,
            title: tooltipFormatter.value.format(labels.value[index]),
            value: formatFiat(values.value[index]).display,
          }
        },
      },
    },
    scales: {
      x: {
        grid: { display: false, drawTicks: false },
        border: { display: false },
        afterBuildTicks: axis => {
          axis.ticks = boundaryTicks.value.map(value => ({ value }))
        },
        ticks: {
          color: LABEL_COLOR,
          font: FONT,
          padding: 8,
          maxRotation: 0,
          autoSkipPadding: 24,
          callback: value => xLabel(value as number),
        },
      },
      y: {
        position: 'right',
        beginAtZero: true,
        grid: { display: false, drawTicks: false },
        border: { display: false },
        ticks: {
          color: LABEL_COLOR,
          font: FONT,
          maxTicksLimit: 5,
          // Figma sets each label under its grid line, flush right.
          labelOffset: 18,
          crossAlign: 'far',
          padding: 36,
          callback: value => formatFiatCompact(value).display,
        },
      },
    },
  }
})
</script>
