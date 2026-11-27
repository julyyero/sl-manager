import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { CHART_H, CHART_W } from './chart'

export type Layout = 'full' | 'chart'

export const IDS = {
  main: { containerID: 1, containerName: 'main' },
  chart: { containerID: 2, containerName: 'chart' },
  side: { containerID: 3, containerName: 'side' },
  events: { containerID: 4, containerName: 'events' },
} as const

export type TextSlot = 'main' | 'side'

const TOP_H = 132

// Swipes make the firmware scroll-bounce whichever text container captures events. Capturing on a
// blank full-screen layer behind everything keeps the visible text still.
const eventLayer = () =>
  new TextContainerProperty({
    ...IDS.events,
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: 288,
    borderWidth: 0,
    paddingLength: 0,
    isEventCapture: 1,
    content: ' ',
  })

function layoutContainers(layout: Layout, texts: Partial<Record<TextSlot, string>>) {
  if (layout === 'full') {
    return {
      containerTotalNum: 2,
      textObject: [
        eventLayer(),
        new TextContainerProperty({
          ...IDS.main,
          xPosition: 0,
          yPosition: 0,
          width: 576,
          height: 288,
          borderWidth: 0,
          paddingLength: 6,
          isEventCapture: 0,
          content: texts.main ?? ' ',
        }),
      ],
    }
  }
  return {
    containerTotalNum: 4,
    textObject: [
      eventLayer(),
      new TextContainerProperty({
        ...IDS.main,
        xPosition: 0,
        yPosition: 0,
        width: 576,
        height: TOP_H,
        borderWidth: 0,
        paddingLength: 6,
        isEventCapture: 0,
        content: texts.main ?? ' ',
      }),
      new TextContainerProperty({
        ...IDS.side,
        xPosition: CHART_W + 8,
        yPosition: TOP_H + 4,
        width: 576 - CHART_W - 8,
        height: 288 - TOP_H - 4,
        borderWidth: 0,
        paddingLength: 4,
        isEventCapture: 0,
        content: texts.side ?? ' ',
      }),
    ],
    imageObject: [
      new ImageContainerProperty({
        ...IDS.chart,
        xPosition: 0,
        yPosition: 288 - CHART_H,
        width: CHART_W,
        height: CHART_H,
      }),
    ],
  }
}

// Text containers reject content over 999 bytes; clip defensively rather than fail the render.
const clip = (s: string) => {
  const bytes = new TextEncoder().encode(s)
  return bytes.length <= 990 ? s : new TextDecoder().decode(bytes.slice(0, 990))
}

export class Display {
  private created = false
  private layout: Layout | null = null
  private lastText: Partial<Record<TextSlot, string>> = {}
  private imageBusy = false
  private pendingImage: (() => Promise<Uint8Array>) | null = null
  private pageGeneration = 0

  constructor(private bridge: EvenAppBridge) {}

  get currentLayout() {
    return this.layout
  }

  async show(layout: Layout, texts: Partial<Record<TextSlot, string>>) {
    const clipped = Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, clip(v ?? ' ')])) as Partial<Record<TextSlot, string>>
    if (this.layout === layout) {
      await Promise.all((Object.keys(clipped) as TextSlot[]).map(slot => this.setText(slot, clipped[slot]!)))
      return
    }
    this.layout = layout
    this.pageGeneration++
    this.lastText = { ...clipped }
    const containers = layoutContainers(layout, clipped)
    if (!this.created) {
      this.created = true
      const result = await this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(containers))
      // After a WebView reload the glasses still hold the previous page, and the startup page can only
      // be created once; replace that page instead of writing into its stale containers.
      if (result !== 0 && !(await this.bridge.rebuildPageContainer(new RebuildPageContainer(containers)))) {
        console.error('page creation failed:', result)
      }
    } else {
      const ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer(containers))
      if (!ok) console.error('rebuildPageContainer failed')
    }
  }

  async setText(slot: TextSlot, content: string) {
    content = clip(content || ' ')
    if (this.lastText[slot] === content) return
    if (slot === 'side' && this.layout !== 'chart') return
    this.lastText[slot] = content
    await this.bridge.textContainerUpgrade(new TextContainerUpgrade({ ...IDS[slot], content }))
  }

  // Image pushes take ~0.5-2s over BLE and must be serial; intermediate frames are dropped so the
  // display always converges on the most recent request.
  pushImage(render: () => Promise<Uint8Array>) {
    if (this.layout !== 'chart') return
    this.pendingImage = render
    if (!this.imageBusy) void this.drainImages()
  }

  private async drainImages() {
    this.imageBusy = true
    while (this.pendingImage) {
      const render = this.pendingImage
      this.pendingImage = null
      const generation = this.pageGeneration
      try {
        const bytes = await render()
        if (generation !== this.pageGeneration || this.layout !== 'chart') continue
        const result = await this.bridge.updateImageRawData(new ImageRawDataUpdate({ ...IDS.chart, imageData: bytes }))
        if (result !== 'success') console.error('updateImageRawData:', result)
      } catch (err) {
        console.error('chart render failed', err)
      }
    }
    this.imageBusy = false
  }
}
