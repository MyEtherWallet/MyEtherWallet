import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, watch } from 'vue'
import { Chart } from 'chart.js'
import HistoryChart from '@/modules/portfolio/components/history/HistoryChart.vue'

vi.mock('@/composables/useCurrency', () => ({
  useCurrency: () => ({
    formatFiat: (v: number) => ({ display: String(v) }),
    currencySymbol: ref('$'),
    rate: ref(1),
  }),
}))

/** jsdom has no 2D canvas: hand Chart.js a no-op context so it can render. */
const fakeContext = (canvas: HTMLCanvasElement) =>
  new Proxy({ canvas } as Record<PropertyKey, unknown>, {
    get: (t, p) =>
      p in t ? t[p] : () => ({ width: 0, addColorStop: () => undefined }),
    set: (t, p, v) => {
      t[p] = v
      return true
    },
  })

const rejections: unknown[] = []
const onRejection = (reason: unknown) => rejections.push(reason)

beforeAll(() => {
  // The fake context can't interpolate the gradient fill; animations are noise here.
  Chart.defaults.animation = false
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    function (this: HTMLCanvasElement) {
      return fakeContext(this) as unknown as CanvasRenderingContext2D
    } as unknown as HTMLCanvasElement['getContext'],
  )
})

afterEach(() => {
  process.off('unhandledRejection', onRejection)
  rejections.length = 0
})

describe('HistoryChart', () => {
  // APP-MEW-WEB-1VG / 1FZ: vue-chartjs queues `chart.update()` on nextTick when
  // the data changes. If a post-flush hook (onMounted, a `flush: 'post'`
  // watcher) unmounts the chart in that same tick, the chart is destroyed
  // first and the queued update read `null.ownerDocument`. Fixed upstream in
  // vue-chartjs 5.3.5.
  it('does not update a chart that was unmounted in the same tick', async () => {
    process.on('unhandledRejection', onRejection)
    const points = ref([
      { timestamp: 1, value: 10 },
      { timestamp: 2, value: 12 },
    ])
    const show = ref(true)
    const Host = defineComponent({
      setup() {
        watch(points, () => (show.value = false), { flush: 'post' })
        return () =>
          show.value ? h(HistoryChart, { data: points.value }) : null
      },
    })
    mount(Host, { attachTo: document.body })
    await flushPromises()

    points.value = [...points.value, { timestamp: 3, value: 11 }]
    await nextTick()
    await flushPromises()
    await new Promise(r => setTimeout(r))

    expect(show.value).toBe(false)
    expect(rejections.map(String)).toEqual([])
  })
})
