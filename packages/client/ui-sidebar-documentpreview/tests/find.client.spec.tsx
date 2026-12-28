// @vitest-environment jsdom
/**
 * The find bar over the text body: the toolbar control opens it, typing runs
 * debounced, settled matches mark the plain body and land the current one —
 * loading pages until it is held — and stepping wraps. A body with its own
 * find keeps the control and the bar out.
 *
 * jsdom lays nothing out, so a line's `offsetTop` is its number times one line
 * height (the same geometry stub the navigation spec uses), letting the landing
 * scroll record itself.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { createElement, useCallback, type ReactNode } from 'react'
import type { RemoteFailure, RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { WorkspaceFileFind } from '@deepseek-ai/dsh-api-workspace-files/types'
import { TextPreview } from '../src/client/TextPreview.tsx'
import type { TextPreviewProps } from '../src/client/TextPreview.tsx'
import type { DocumentBodyOwner, DocumentScrollNavigation } from '../src/client/document/contract.ts'
import { textBodyDefinition } from '../src/client/text/index.ts'
import { documentSlots, harness, page, PATH, settle, TAB_ID } from './fixtures.client.ts'

const LINE_HEIGHT = 20

let offsetTop: PropertyDescriptor | undefined

beforeAll(() => {
  offsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')
  Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
    configurable: true,
    get(this: HTMLElement) {
      const line = this.getAttribute('data-textpreview-line')
      return line === null ? 0 : (Number(line) - 1) * LINE_HEIGHT
    },
  })
})

afterAll(() => {
  if (offsetTop !== undefined) Object.defineProperty(HTMLElement.prototype, 'offsetTop', offsetTop)
})

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); cleanup() })

type MatchNote = { lineNumber: number; start: number; end: number }

const found = (matches: readonly MatchNote[], truncated = false): RemoteResult<WorkspaceFileFind> => ({
  ok: true,
  value: { absolutePath: '/host/project/work/notes.md', version: 'v1', matches: matches.map(match => ({ ...match, line: 'line text' })), truncated },
})

/** The counter's current text, read off the bar. */
const count = (container: HTMLElement): string | null =>
  container.querySelector('[data-textpreview-find-count]')?.getAttribute('data-textpreview-find-count') ?? null

type VirtualBodyProps = {
  readonly scrollportRef: DocumentBodyOwner['scrollportRef']
  readonly navigation: DocumentScrollNavigation
}

/** A virtualized body: it owns its scrollport and reveals lines through the navigation it reports. */
function VirtualBody({ scrollportRef, navigation }: VirtualBodyProps): ReactNode {
  const bind = useCallback((scrollport: HTMLElement | null): void => { scrollportRef(scrollport, navigation) }, [scrollportRef, navigation])
  return <div data-virtual ref={bind} />
}

/** The document slot with the virtualized body in place of the plain one. */
const virtualSlots = (navigation: DocumentScrollNavigation): TextPreviewProps['renderSlot'] =>
  documentSlots((_key: unknown, owner: unknown) => createElement(VirtualBody, { ...owner as object, navigation } as VirtualBodyProps))

/** Click the toolbar's find control and return the bar's input. */
const clickFind = (container: HTMLElement): HTMLInputElement => {
  act(() => { fireEvent.click(container.querySelector('[data-textpreview-tool="find"]')!) })
  return container.querySelector('[data-textpreview-find-input]') as HTMLInputElement
}

/** Render one body with its first page. */
async function mounted() {
  const h = harness({ 1: page(1, ['alpha here', 'no match', 'alpha again'], false) })
  const view = render(<TextPreview {...h.props()} />)
  await settle()
  return { h, view, open: () => clickFind(view.container) }
}

describe('the find bar', () => {
  it('opens from the toolbar search control without body focus', async () => {
    const { view } = await mounted()
    // No focus anywhere in the body: the control is the only way in.
    await act(async () => { fireEvent.click(view.container.querySelector('[data-textpreview-tool="find"]')!) })
    const input = view.container.querySelector('[data-textpreview-find-input]') as HTMLInputElement
    expect(input).not.toBeNull()
    expect(document.activeElement).toBe(input)
  })

  it('keeps the control and the bar out of a body that brings its own find', async () => {
    const h = harness({ 1: page(1, ['alpha here'], false) })
    const own = { ...textBodyDefinition(() => 'own'), id: 'own-find', ownFind: true }
    const view = render(<TextPreview {...h.props()} useDocumentPreviews={select => select([own])} />)
    await settle()
    act(() => { h.instance.actions.findOpened(TAB_ID) })
    expect(view.container.querySelector('[data-textpreview-tool="find"]')).toBeNull()
    expect(view.container.querySelector('[data-textpreview-find-bar]')).toBeNull()
  })

  it('closes on Escape', async () => {
    const { view, open } = await mounted()
    const input = open()
    expect(input).not.toBeNull()
    expect(document.activeElement).toBe(input)
    await act(async () => { fireEvent.keyDown(input, { key: 'Escape' }) })
    expect(view.container.querySelector('[data-textpreview-find-bar]')).toBeNull()
  })

  it('runs the typed query after the debounce and marks the plain body', async () => {
    const { h, view, open } = await mounted()
    const input = open()
    await act(async () => { fireEvent.change(input, { target: { value: 'alpha' } }) })
    expect(h.find).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    expect(h.find).toHaveBeenCalledWith(expect.anything(), { path: PATH }, { query: 'alpha' }, expect.anything())
    h.find.mockReturnValue(Promise.resolve(found([{ lineNumber: 1, start: 0, end: 5 }, { lineNumber: 3, start: 0, end: 5 }])))
    await act(async () => { fireEvent.change(input, { target: { value: 'alphas' } }) })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(count(view.container)).toBe('1 / 2')
    expect(view.container.querySelectorAll('[data-textpreview-find-hit]')).toHaveLength(2)
    expect(view.container.querySelector('[data-textpreview-find-current]')?.getAttribute('data-textpreview-find-current')).toBe('1')
  })

  it('steps with wrap-around and a truncated count marker', async () => {
    const { h, view, open } = await mounted()
    const input = open()
    const hit = (lineNumber: number): MatchNote => ({ lineNumber, start: 0, end: 1 })
    h.find.mockReturnValue(Promise.resolve(found([hit(1), hit(3), hit(4)], true)))
    await act(async () => { fireEvent.change(input, { target: { value: 'a' } }) })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    expect(count(view.container)).toBe('2 / 3+')
    await act(async () => { fireEvent.click(view.container.querySelector('[data-textpreview-find-next]')!) })
    await act(async () => { fireEvent.click(view.container.querySelector('[data-textpreview-find-next]')!) })
    // The last step wraps back to the first match.
    expect(count(view.container)).toBe('1 / 3+')
    await act(async () => { fireEvent.click(view.container.querySelector('[data-textpreview-find-previous]')!) })
    expect(count(view.container)).toBe('3 / 3+')
  })

  it('loads the page a beyond-the-content match needs and lands it once', async () => {
    const h = harness({ 1: page(1, ['first page'], false), 2: page(2, ['second page'], true) })
    const view = render(<TextPreview {...h.props()} />)
    await settle()
    const input = clickFind(view.container)
    h.find.mockReturnValue(Promise.resolve(found([{ lineNumber: 2, start: 0, end: 3 }])))
    await act(async () => { fireEvent.change(input, { target: { value: 'hit' } }) })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(h.read).toHaveBeenCalledWith(expect.anything(), expect.anything(), 2, expect.anything())
    const find = h.instance.getSnapshot().byTab[TAB_ID]?.find
    expect(find?.landed).toBe(0)
    // The landing scrolled the body to the match's line.
    expect(h.instance.getSnapshot().byTab[TAB_ID]?.scrollTop).toBe(LINE_HEIGHT)
  })

  it('lands a match on a renderer-owned scrollport by revealing its line, leaving the offset to its scroll event', async () => {
    const h = harness({ 1: page(1, ['alpha here', 'no match', 'alpha again'], false) })
    const navigation = { revealLine: vi.fn(), restoreScroll: vi.fn() }
    const view = render(<TextPreview {...h.props()} renderSlot={virtualSlots(navigation)} />)
    await settle()
    await act(async () => { fireEvent.click(view.container.querySelector('[data-textpreview-tool="find"]')!) })
    const input = view.container.querySelector('[data-textpreview-find-input]') as HTMLInputElement
    h.find.mockReturnValue(Promise.resolve(found([{ lineNumber: 3, start: 0, end: 5 }])))
    await act(async () => { fireEvent.change(input, { target: { value: 'alpha' } }) })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    expect(navigation.revealLine).toHaveBeenCalledTimes(1)
    expect(navigation.revealLine).toHaveBeenCalledWith(3)
    expect(h.instance.getSnapshot().byTab[TAB_ID]?.find?.landed).toBe(0)
    expect(h.instance.getSnapshot().byTab[TAB_ID]?.scrollTop).toBe(0)
  })

  it('drops a settlement the bar has left behind and shows a failed run', async () => {
    const { h, view, open } = await mounted()
    const input = open()
    let resolveFind: ((result: RemoteResult<WorkspaceFileFind>) => void) | undefined
    h.find.mockReturnValue(new Promise<RemoteResult<WorkspaceFileFind>>((resolve) => { resolveFind = resolve }))
    await act(async () => { fireEvent.change(input, { target: { value: 'slow' } }) })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await act(async () => { fireEvent.change(input, { target: { value: 'fast' } }) })
    await act(async () => { resolveFind?.(found([{ lineNumber: 1, start: 0, end: 4 }])) })
    await settle()
    // 'slow' answered a query the bar no longer holds, so nothing settled.
    expect(count(view.container)).toBe('find.none')
    h.find.mockReturnValue(Promise.resolve({
      ok: false, error: { code: 'gateway/bad-request', message: 'bad regex', details: {} } as unknown as RemoteFailure,
    }))
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    await settle()
    expect(view.container.querySelector('[data-textpreview-find-error]')).not.toBeNull()
  })

  it('toggles case sensitivity through the bar and reruns with the next flags', async () => {
    const { h, view, open } = await mounted()
    const input = open()
    h.find.mockReturnValue(Promise.resolve(found([{ lineNumber: 1, start: 0, end: 3 }])))
    await act(async () => { fireEvent.change(input, { target: { value: 'alp' } }) })
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    await settle()
    await act(async () => { fireEvent.click(view.container.querySelector('[data-textpreview-find-case]')!) })
    expect(h.find).toHaveBeenLastCalledWith(expect.anything(), { path: PATH }, { query: 'alp', caseSensitive: true }, expect.anything())
  })
})
