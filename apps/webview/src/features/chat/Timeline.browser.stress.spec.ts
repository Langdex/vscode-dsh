// @vitest-environment node
import { expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'

const browser = [
  process.env.DSH_TEST_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((path) => path !== undefined && existsSync(path))
const root = resolve(import.meta.dirname, '../../..')

// Real CSS overflow is absent from jsdom. Run this with the stress suite and
// Chrome/Edge installed (or DSH_TEST_BROWSER pointing to a Chromium executable).
it.skipIf(browser === undefined)(
  'keeps navigation and work log overflow bounded and reply completion scroll smooth',
  { tags: ['stress'], timeout: 80_000 },
  async () => {
    const fixture = resolve(root, `__work_log_${process.pid}.html`)
    const cache = resolve(root, '../../node_modules/.cache')
    const profile = await mkdtemp(resolve(cache, 'work-log-browser-'))
    if (!profile.startsWith(cache + sep)) throw new Error('Browser profile escaped test cache')
    const html = await readFile(resolve(import.meta.dirname, 'work-log-browser-fixture.html'), 'utf8')
    await writeFile(fixture, html)
    const server = await createServer({
      root,
      configFile: resolve(root, 'vite.config.ts'),
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'error',
    })
    let child: ReturnType<typeof spawn> | undefined
    let socket: WebSocket | undefined
    const pending = new Map<
      number,
      { resolve: (value: Record<string, unknown>) => void; reject: (reason: Error) => void }
    >()
    try {
      await server.listen()
      const address = server.httpServer!.address()
      if (address === null || typeof address === 'string') throw new Error('No test server port')
      const origin = `http://127.0.0.1:${address.port}`
      child = spawn(
        browser!,
        [
          '--headless=new',
          '--no-sandbox',
          '--disable-gpu',
          '--no-first-run',
          '--no-default-browser-check',
          '--remote-debugging-port=0',
          '--remote-debugging-address=127.0.0.1',
          `--user-data-dir=${profile}`,
          '--window-size=780,1100',
          'about:blank',
        ],
        { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
      )
      const endpoint = await new Promise<string>((resolveEndpoint, reject) => {
        let stderr = ''
        const timer = setTimeout(
          () => reject(new Error(`Browser did not start: ${stderr.slice(-1000)}`)),
          10_000,
        )
        child!.once('error', (error) => {
          clearTimeout(timer)
          reject(error)
        })
        child!.stderr!.on('data', (data: Buffer) => {
          stderr += data.toString()
          const match = /DevTools listening on (ws:\/\/\S+)/u.exec(stderr)
          if (match !== null) {
            clearTimeout(timer)
            resolveEndpoint(match[1]!)
          }
        })
      })
      const host = new URL(endpoint).host
      const targets = (await (await fetch(`http://${host}/json/list`)).json()) as {
        type: string
        webSocketDebuggerUrl: string
      }[]
      socket = new WebSocket(targets.find((target) => target.type === 'page')!.webSocketDebuggerUrl)
      await new Promise<void>((resolveOpen, reject) => {
        socket!.addEventListener('open', () => resolveOpen(), { once: true })
        socket!.addEventListener('error', () => reject(new Error('Debugger connection failed')), {
          once: true,
        })
      })
      let id = 0
      socket.addEventListener('message', (event) => {
        const value = JSON.parse(String(event.data)) as {
          id?: number
          result?: Record<string, unknown>
          error?: unknown
        }
        if (value.id === undefined) return
        const request = pending.get(value.id)
        pending.delete(value.id)
        if (value.error === undefined) request?.resolve(value.result ?? {})
        else request?.reject(new Error(JSON.stringify(value.error)))
      })
      socket.addEventListener('close', () => {
        for (const request of pending.values()) request.reject(new Error('Debugger closed'))
        pending.clear()
      })
      const send = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
        new Promise((resolveResult, reject) => {
          const requestId = ++id
          pending.set(requestId, { resolve: resolveResult, reject })
          socket!.send(JSON.stringify({ id: requestId, method, params }))
        })
      const evaluate = async (expression: string): Promise<unknown> => {
        const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (result.exceptionDetails !== undefined) throw new Error(JSON.stringify(result.exceptionDetails))
        return (result.result as { value?: unknown }).value
      }
      const settle = (): Promise<unknown> =>
        evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
      const transcriptScrollbar = (): Promise<unknown> =>
        evaluate(`(() => {
          const viewport = document.querySelector('.dsh-timeline');
          const style = getComputedStyle(viewport);
          return { gutter: style.scrollbarGutter, width: style.scrollbarWidth,
            reserved: viewport.offsetWidth - viewport.clientWidth };
        })()`)
      const toggleStyle = (): Promise<unknown> =>
        evaluate(`(() => {
          const style = getComputedStyle(document.querySelector('.dsh-conversation__timeline-toggle'));
          return { border: style.borderColor, background: style.backgroundColor, color: style.color };
        })()`)
      type NavigationMotion = {
        opacity: readonly number[]
        inert: boolean
        hidden: string | null
        scrollbar: string
        widths: readonly number[]
      }
      const animateNavigation = async (open: boolean): Promise<NavigationMotion> =>
        (await evaluate(`(async () => {
          const viewport = document.querySelector('.dsh-timeline');
          const widths = [viewport.clientWidth];
          window.setNavigationOpen(${open});
          const rail = document.querySelector('.dsh-conversation-navigation');
          const animations = [...(rail?.getAnimations() ?? []), ...viewport.getAnimations()];
          const fade = animations.find(animation => animation.transitionProperty === 'opacity');
          const result = { opacity: fade?.effect.getKeyframes().map(frame => Number(frame.opacity)),
            inert: rail?.inert, hidden: rail?.getAttribute('aria-hidden'),
            scrollbar: getComputedStyle(viewport).scrollbarWidth };
          let frame;
          const sample = () => {
            widths.push(viewport.clientWidth);
            frame = requestAnimationFrame(sample);
          };
          sample();
          await Promise.allSettled(animations.map(animation => animation.finished));
          cancelAnimationFrame(frame);
          widths.push(viewport.clientWidth);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          widths.push(viewport.clientWidth);
          return { ...result, widths };
        })()`)) as NavigationMotion
      const expectSmoothWidth = (widths: readonly number[], open: boolean): void => {
        const from = widths[0]!
        const to = widths.at(-1)!
        const change = open ? from - to : to - from
        expect(change).toBeGreaterThan(5)
        expect(Math.abs(widths[1]! - from)).toBeLessThanOrEqual(1)
        expect(Math.abs(widths.at(-2)! - to)).toBeLessThanOrEqual(1)
        expect(widths.some((width) => width > Math.min(from, to) + 1 && width < Math.max(from, to) - 1)).toBe(
          true,
        )
      }
      {
        await send('Page.navigate', {
          url: `${origin}/__work_log_${process.pid}.html?tool-heights=1`,
        })
        const groupSelector = '.dsh-focused-tools__summary'
        await expect
          .poll(
            async () => {
              try {
                return await evaluate(`location.search.includes('tool-heights=1') &&
              !!document.querySelector('.dsh-timeline')`)
              } catch {
                return false
              }
            },
            { timeout: 8_000 },
          )
          .toBe(true)
        const heights = (await evaluate(`(async () => {
          const nextFrame = () => new Promise(requestAnimationFrame);
          document.querySelector('.dsh-focused-turn__finish-summary[aria-expanded="false"]')?.click();
          await nextFrame();
          const process = document.querySelector('.dsh-focused-turn__summary:not(.dsh-focused-turn__finish-summary)');
          if (process?.getAttribute('aria-expanded') === 'false') process.click();
          await nextFrame();
          const group = document.querySelector('${groupSelector}');
          if (group?.getAttribute('aria-expanded') === 'false') group.click();
          await nextFrame();
          const selector = '.dsh-tool-row__summary, .dsh-tool-card__summary';
          const tools = [...document.querySelectorAll('.dsh-timeline__tool-call[data-tool-call-id]')];
          const read = (header) => header.getBoundingClientRect().height;
          const waitForMotion = async (element) => {
            await nextFrame();
            await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
          };
          const headers = tools.map(tool => ({ id: tool.dataset.toolCallId, header: tool.querySelector(selector) }));
          const collapsed = Object.fromEntries(headers.map(({ id, header }) => [id, read(header)]));
          const search = read(document.querySelector('[data-tool="web_search"] .dsh-tool-row__summary'));
          const expanded = [];
          for (const id of ['t5', 't6']) {
            const header = headers.find(tool => tool.id === id).header;
            const button = header.querySelector('.dsh-tool-row__toggle') ?? header;
            button.click();
            const details = document.getElementById(button.getAttribute('aria-controls'));
            await waitForMotion(details);
            expanded.push({ id, height: read(header) });
            button.click();
            await waitForMotion(details);
          }
          return { search, collapsed, expanded };
        })()`)) as {
          search: number
          collapsed: Record<string, number>
          expanded: { id: string; height: number }[]
        }
        expect(Object.keys(heights.collapsed)).toHaveLength(9)
        expect(heights.search).toBeGreaterThan(0)
        for (const [id, height] of Object.entries(heights.collapsed))
          expect(height, `${id} collapsed`).toBeCloseTo(heights.search, 1)
        for (const { id, height } of heights.expanded)
          expect(height, `${id} expanded`).toBeCloseTo(heights.search, 1)
      }
      {
        await send('Page.navigate', {
          url: `${origin}/__work_log_${process.pid}.html?navigation=1`,
        })
        await expect
          .poll(
            async () => {
              try {
                return await evaluate(
                  `location.search.includes('navigation=1') && !!window.setNavigationOpen`,
                )
              } catch {
                return false
              }
            },
            { timeout: 8_000 },
          )
          .toBe(true)
        const initialScrollbar = await transcriptScrollbar()
        expect(initialScrollbar).toMatchObject({ gutter: 'stable', width: 'thin' })
        const closedStyle = (await toggleStyle()) as { border: string; background: string; color: string }
        const entrance = await animateNavigation(true)
        expect(entrance).toMatchObject({
          opacity: [0, 1],
          inert: false,
          hidden: null,
          scrollbar: 'none',
        })
        expectSmoothWidth(entrance.widths, true)
        const openedStyle = (await toggleStyle()) as typeof closedStyle
        expect(openedStyle.border).toBe(closedStyle.border)
        expect(openedStyle.background).not.toBe(closedStyle.background)
        expect(openedStyle.color).not.toBe(closedStyle.color)
        expect(await transcriptScrollbar()).toEqual({ gutter: 'auto', width: 'none', reserved: 0 })
        await expect
          .poll(() => evaluate("document.querySelector('[aria-current=location]')?.ariaLabel"))
          .toBe('Prompt 95')
        const initial = (await evaluate(`(() => {
          const rail = document.querySelector('.dsh-conversation-navigation');
          const marker = rail.querySelector('[aria-current=location]');
          const box = marker.getBoundingClientRect();
          return { x: box.x + 10, y: box.y + box.height / 2,
            oldRowMounted: !!document.querySelector('[data-node-id="prompt-1"]') };
        })()`)) as { x: number; y: number; oldRowMounted: boolean }
        expect(initial.oldRowMounted).toBe(false)
        const visibleMarkers = async (): Promise<number> =>
          (await evaluate(`(() => {
            const scroller = document.querySelector('.dsh-conversation-navigation__scroll');
            const track = scroller.getBoundingClientRect();
            return [...scroller.querySelectorAll('.dsh-conversation-navigation__marker > span')].filter(mark => {
              const box = mark.getBoundingClientRect();
              return box.top < track.bottom && box.bottom > track.top;
            }).length;
          })()`)) as number
        // Ticks keep a 10 px minimum spacing, so one screen holds at most one
        // tick per 10 px plus the tick clipped by either edge.
        const expectVisibleMarkersBounded = async (): Promise<void> => {
          const limit = (await evaluate(`(() => {
            const scroller = document.querySelector('.dsh-conversation-navigation__scroll');
            return Math.floor(scroller.clientHeight / 10) + 1;
          })()`)) as number
          expect(await visibleMarkers()).toBeLessThanOrEqual(limit)
        }
        const edgeFades = (): Promise<unknown> =>
          evaluate(`(() => {
            const scroller = document.querySelector('.dsh-conversation-navigation__scroll');
            const style = getComputedStyle(scroller);
            return { top: scroller.dataset.fadeTop, bottom: scroller.dataset.fadeBottom,
              mask: style.maskImage !== 'none' || style.webkitMaskImage !== 'none' };
          })()`)
        await expect.poll(edgeFades).toEqual({ top: 'true', bottom: 'false', mask: true })
        await expectVisibleMarkersBounded()
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: initial.x, y: initial.y })
        await expect
          .poll(() => evaluate("!!document.querySelector('.dsh-conversation-navigation__preview')"))
          .toBe(true)
        const previewState = (await evaluate(`(() => {
          const rail = document.querySelector('.dsh-conversation-navigation');
          const card = rail.querySelector('.dsh-conversation-navigation__preview');
          const track = rail.querySelector('.dsh-conversation-navigation__scroll').getBoundingClientRect();
          const app = rail.closest('.dsh-app').getBoundingClientRect();
          const bounds = card.getBoundingClientRect();
          return { prompt: card.querySelector('strong').textContent, reply: card.querySelector('p').textContent,
            fits: bounds.left >= app.left && bounds.right <= track.left && bounds.bottom <= app.bottom };
        })()`)) as { prompt: string; reply: string; fits: boolean }
        expect(previewState.prompt).toBe('Prompt 95')
        expect(previewState.reply).toContain('Reply 95 with details.')
        expect(previewState.fits).toBe(true)
        await expect
          .poll(() =>
            evaluate(`(() => {
              const mark = document.querySelector('[data-marker-index="95"] > span');
              const neighbors = [91, 92, 93, 94, 95].map(index =>
                document.querySelector('[data-marker-index="' + index + '"] > span').getBoundingClientRect());
              return { widths: neighbors.map(rect => rect.width), height: mark.getBoundingClientRect().height,
                rightAligned: neighbors.every(rect => rect.right === neighbors[0].right) };
            })()`),
          )
          .toEqual({ widths: [7, 9, 13, 17, 22], height: 3, rightAligned: true })
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 })
        await expect
          .poll(() =>
            evaluate(`(() => {
              const mark = document.querySelector('[data-marker-index="95"] > span').getBoundingClientRect();
              return { width: mark.width, height: mark.height,
                previewOpen: Boolean(document.querySelector('.dsh-conversation-navigation__preview')) };
            })()`),
          )
          .toEqual({ width: 7, height: 2, previewOpen: false })
        await evaluate(`(() => {
          const marker = document.querySelector('[aria-current=location]');
          marker.focus({ preventScroll: true });
          marker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        })()`)
        await expect.poll(() => evaluate('document.activeElement?.ariaLabel')).toBe('Prompt 0')
        await evaluate(
          "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))",
        )
        await expect.poll(() => evaluate('document.activeElement?.ariaLabel')).toBe('Prompt 1')
        await evaluate('document.activeElement.click()')
        await expect
          .poll(() =>
            evaluate(`(() => {
              const viewport = document.querySelector('.dsh-timeline');
              const row = viewport.querySelector('[data-node-id="prompt-1"]');
              const offset = row?.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
              return offset >= 0 && offset <= 24 && viewport.dataset.scrollFollow === 'free' &&
                document.querySelector('[aria-current=location]')?.ariaLabel === 'Prompt 1';
            })()`),
          )
          .toBe(true)
        const beforeWheel = (await evaluate("document.querySelector('.dsh-timeline').scrollTop")) as number
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 150, y: 250, deltaX: 0, deltaY: 600 })
        await expect
          .poll(() => evaluate("document.querySelector('.dsh-timeline').scrollTop"))
          .toBeGreaterThan(beforeWheel)
        await expect
          .poll(() => evaluate("document.querySelector('[aria-current=location]')?.ariaLabel"))
          .not.toBe('Prompt 1')
        type ReadingPosition = { id?: string; offset: number; follow: string }
        const readPosition = async (id?: string): Promise<ReadingPosition> =>
          (await evaluate(`(() => {
            const viewport = document.querySelector('.dsh-timeline');
            const { top, bottom } = viewport.getBoundingClientRect();
            const id = ${JSON.stringify(id)};
            const row = [...viewport.querySelectorAll('.dsh-timeline__row')].find(row => {
              if (id !== undefined) return row.dataset.nodeId === id;
              const offset = row.getBoundingClientRect().top;
              return offset >= top && offset < bottom;
            });
            return { id: row?.dataset.nodeId, offset: row ? row.getBoundingClientRect().top - top : 0,
              follow: viewport.dataset.scrollFollow };
          })()`)) as ReadingPosition
        await settle()
        const beforeToggle = await readPosition()
        expect(beforeToggle.id).toBeDefined()
        for (const open of [false, true]) {
          await animateNavigation(open)
          const afterToggle = await readPosition(beforeToggle.id)
          expect(afterToggle).toMatchObject({ id: beforeToggle.id, follow: 'free' })
          expect(Math.abs(afterToggle.offset - beforeToggle.offset), `open=${open}`).toBeLessThanOrEqual(2)
        }
        await evaluate("document.documentElement.style.zoom = '1.5'")
        let scrollHeight: number | undefined
        for (const turns of [5, 14, 5]) {
          await evaluate(`window.setNavigationHistory(${turns})`)
          await settle()
          const geometry = (await evaluate(`(() => {
            const rail = document.querySelector('.dsh-conversation-navigation');
            const scroller = rail.querySelector('.dsh-conversation-navigation__scroll');
            const track = scroller.getBoundingClientRect();
            const markers = rail.querySelectorAll('.dsh-conversation-navigation__marker > span');
            const topbar = document.querySelector('.dsh-conversation__topbar').getBoundingClientRect();
            const toggle = document.querySelector('.dsh-conversation__timeline-toggle').getBoundingClientRect();
            const viewport = document.querySelector('.dsh-timeline').getBoundingClientRect();
            const shell = rail.parentElement.getBoundingClientRect();
            return {
              scrollHeight: track.height,
              button: { width: toggle.width, height: toggle.height, right: topbar.right - toggle.right },
              railOnRight: Math.abs(track.left - viewport.right) <= 1 && Math.abs(track.right - shell.right) <= 1,
              marks: [...markers].map(mark => {
                const { right, top, width, height } = mark.getBoundingClientRect();
                return { right: track.right - right, top, width, height };
              })
            };
          })()`)) as {
            scrollHeight: number
            button: { width: number; height: number; right: number }
            railOnRight: boolean
            marks: { right: number; top: number; width: number; height: number }[]
          }
          expect(geometry.button).toEqual({ width: 36, height: 36, right: 6 })
          expect(geometry.railOnRight).toBe(true)
          expect(geometry.scrollHeight).toBeCloseTo(696)
          scrollHeight ??= geometry.scrollHeight
          expect(geometry.scrollHeight).toBe(scrollHeight)
          expect(geometry.marks).toHaveLength(turns)
          for (const [index, mark] of geometry.marks.entries()) {
            expect(mark.right).toBe(4.5)
            expect(mark.width).toBe(10.5)
            expect(mark.height).toBe(3)
            expect(mark.top - geometry.marks[0]!.top).toBeCloseTo(index * 18)
          }
        }
        await evaluate('window.setNavigationHistory(240)')
        await expect
          .poll(() =>
            evaluate(`(() => {
              const track = document.querySelector('.dsh-conversation-navigation__scroll');
              return { overflow: track.dataset.overflow, scrollable: track.scrollHeight > track.clientHeight,
                width: getComputedStyle(track).scrollbarWidth,
                virtualized: track.querySelectorAll('button').length < 240 };
            })()`),
          )
          .toEqual({ overflow: 'true', scrollable: true, width: 'none', virtualized: true })
        await evaluate(`(() => {
          const marker = document.querySelector('.dsh-conversation-navigation__marker');
          marker.focus({ preventScroll: true });
          marker.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        })()`)
        await expect.poll(() => evaluate('document.activeElement?.ariaLabel')).toBe('Prompt 239')
        await expect.poll(edgeFades).toEqual({ top: 'true', bottom: 'false', mask: true })
        await evaluate(`(() => {
          const track = document.querySelector('.dsh-conversation-navigation__scroll');
          track.scrollTop = (track.scrollHeight - track.clientHeight) / 2;
        })()`)
        await expect.poll(edgeFades).toEqual({ top: 'true', bottom: 'true', mask: true })
        await expectVisibleMarkersBounded()
        await evaluate(
          "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))",
        )
        await expect.poll(() => evaluate('document.activeElement?.ariaLabel')).toBe('Prompt 0')
        await expect.poll(edgeFades).toEqual({ top: 'false', bottom: 'true', mask: true })
        const exit = await animateNavigation(false)
        expect(exit).toMatchObject({
          opacity: [1, 0],
          inert: true,
          hidden: 'true',
          scrollbar: 'none',
        })
        expectSmoothWidth(exit.widths, false)
        await expect
          .poll(() => evaluate("document.querySelector('.dsh-conversation-navigation') === null"))
          .toBe(true)
        expect(await transcriptScrollbar()).toMatchObject({ gutter: 'stable', width: 'thin' })
        {
          await evaluate("document.documentElement.style.zoom = '1'; window.openIndexedNavigation()")
          await expect
            // Virtualization mounts only a subset of the 56 indexed messages.
            .poll(() =>
              evaluate(`(() => {
              const track = document.querySelector('.dsh-conversation-navigation__track');
              const marker = track.querySelector('[data-marker-index]');
              return parseFloat(track.style.getPropertyValue('--dsh-navigation-track-height')) / parseFloat(marker.style.height);
            })()`),
            )
            .toBe(56)
          expect(await evaluate('document.querySelector(\'[data-node-id="prompt-40"]\') === null')).toBe(true)
          await expect
            .poll(() => evaluate("Boolean(document.querySelector('[aria-current=location]'))"))
            .toBe(true)
          await evaluate(`(() => {
            const current = document.querySelector('[aria-current=location]');
            current.focus({ preventScroll: true });
            current.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
          })()`)
          await expect.poll(() => evaluate('document.activeElement?.ariaLabel')).toBe('Prompt 40')
          await evaluate('document.activeElement.click()')
          const beforeIndexFinishes = (await evaluate(`new Promise(resolve => requestAnimationFrame(() => {
            const viewport = document.querySelector('.dsh-timeline');
            const marker = document.querySelector('.dsh-conversation-navigation [aria-label="Prompt 40"]');
            resolve({ scrollTop: viewport.scrollTop, markerTop: marker.getBoundingClientRect().top });
          }))`)) as { scrollTop: number; markerTop: number }
          expect(await evaluate('window.indexedJumpTarget')).toBe('prompt-40')
          await evaluate('window.finishIndexedPage()')
          await expect
            .poll(() =>
              evaluate(
                `document.querySelector('.dsh-conversation-navigation [aria-label="Prompt 40"]')?.dataset.markerIndex`,
              ),
            )
            .toBe('40')
          await expect
            .poll(() =>
              evaluate("document.querySelector('.dsh-conversation-navigation__scroll').dataset.overflow"),
            )
            .toBe('true')
          await expectVisibleMarkersBounded()
          expect(await evaluate('document.querySelector(\'[data-node-id="prompt-40"]\') === null')).toBe(true)
          const afterIndexFinishes = (await evaluate(`(() => {
            const viewport = document.querySelector('.dsh-timeline');
            const marker = document.querySelector('.dsh-conversation-navigation [aria-label="Prompt 40"]');
            return { scrollTop: viewport.scrollTop, markerTop: marker.getBoundingClientRect().top };
          })()`)) as { scrollTop: number; markerTop: number }
          expect(afterIndexFinishes.scrollTop).toBeCloseTo(beforeIndexFinishes.scrollTop, 0)
          // Both pages overflow, so prepending markers keeps the pending jump anchored.
          expect(afterIndexFinishes.markerTop).toBeCloseTo(beforeIndexFinishes.markerTop, 0)
          const landing = (await evaluate(`(async () => {
            window.finishIndexedBody();
            const offsets = [];
            for (let frame = 0; frame < 8; frame++) {
              await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
              const viewport = document.querySelector('.dsh-timeline');
              const row = viewport.querySelector('[data-node-id="prompt-40"]');
              offsets.push(row ? row.getBoundingClientRect().top - viewport.getBoundingClientRect().top : null);
            }
            return offsets;
          })()`)) as (number | null)[]
          expect(
            landing.every((offset) => offset !== null && offset >= 0 && offset <= 24),
            JSON.stringify(landing),
          ).toBe(true)
          await expect
            .poll(() =>
              evaluate(`(() => {
                const viewport = document.querySelector('.dsh-timeline');
                const row = viewport.querySelector('[data-node-id="prompt-40"]');
                const offset = row?.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
                return offset >= 0 && offset <= 24 &&
                  document.querySelector('[aria-current=location]')?.ariaLabel === 'Prompt 40';
              })()`),
            )
            .toBe(true)
        }
      }
      const check = async (): Promise<void> => {
        await settle()
        const geometry = (await evaluate(`(() => {
        const viewport = document.querySelector('.dsh-timeline');
        const canvas = document.querySelector('.dsh-timeline__canvas');
        const last = [...document.querySelectorAll('.dsh-timeline__row')].at(-1);
        const content = document.querySelector('.dsh-timeline__content');
        const visibleEnd = Math.max(canvas.getBoundingClientRect().bottom, last.getBoundingClientRect().bottom, content.getBoundingClientRect().bottom) - viewport.getBoundingClientRect().top + viewport.scrollTop;
        const padding = parseFloat(getComputedStyle(viewport).paddingBottom) || 0;
        return { overflow: viewport.scrollHeight - Math.max(viewport.clientHeight, Math.ceil(visibleEnd + padding)), text: last.textContent };
      })()`)) as { overflow: number; text: string }
        expect(geometry.text).toContain('Hello.')
        expect(geometry.overflow).toBeLessThanOrEqual(2)
      }
      const checkWorkLogWheel = async (): Promise<void> => {
        await evaluate(`(async () => {
          const viewport = document.querySelector('.dsh-timeline');
          const process = viewport.querySelector('.dsh-focused-turn__process:not([hidden])');
          const panel = process.closest('.dsh-focused-turn__disclosure');
          await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished));
          const content = process.querySelector('.dsh-focused-turn__process-content');
          const spacers = Array.from({ length: 2 }, () => {
            const spacer = document.createElement('div');
            spacer.style.height = '600px';
            return spacer;
          });
          viewport.prepend(spacers[0]);
          viewport.append(spacers[1]);
          viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -80 }));
          window.workLogProbe = { viewport, process, content, spacers };
        })()`)
        for (const { edge, deltaY, inner } of [
          { edge: 'top', deltaY: 80, inner: true },
          { edge: 'bottom', deltaY: 80, inner: false },
          { edge: 'top', deltaY: -80, inner: false },
          { edge: 'short', deltaY: 80, inner: false },
        ]) {
          await evaluate(`(() => {
            const { process, content } = window.workLogProbe;
            if ('${edge}' === 'short') {
              content.style.height = '52px';
              content.style.overflow = 'clip';
            }
            process.scrollIntoView({ block: 'center' });
            process.scrollTop = '${edge}' === 'bottom' ? process.scrollHeight : 0;
          })()`)
          await settle()
          const before = (await evaluate(`(() => {
            const { viewport, process } = window.workLogProbe;
            const rect = process.getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
              outer: viewport.scrollTop, inner: process.scrollTop, overflow: process.scrollHeight - process.clientHeight };
          })()`)) as { x: number; y: number; outer: number; inner: number; overflow: number }
          if (edge === 'short') expect(before.overflow).toBe(0)
          else expect(before.overflow).toBeGreaterThan(80)
          await send('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: before.x,
            y: before.y,
            deltaX: 0,
            deltaY,
          })
          await delay(200)
          const after = (await evaluate(`(() => {
            const { viewport, process } = window.workLogProbe;
            return { outer: viewport.scrollTop, inner: process.scrollTop };
          })()`)) as { outer: number; inner: number }
          expect(after.inner - before.inner).toBe(inner ? deltaY : 0)
          expect(after.outer - before.outer, edge).toBe(inner ? 0 : deltaY)
        }
        await evaluate(`(() => {
          const { content, spacers } = window.workLogProbe;
          content.style.height = '';
          content.style.overflow = '';
          spacers.forEach((spacer) => spacer.remove());
          delete window.workLogProbe;
        })()`)
      }
      const checkReasoningMotion = async (): Promise<void> => {
        const motion = (await evaluate(`(async () => {
          const process = document.querySelector('.dsh-focused-turn__process');
          const nextFrame = () => new Promise(requestAnimationFrame);
          await Promise.allSettled(process.closest('.dsh-focused-turn__disclosure').getAnimations({ subtree: true }).map(animation => animation.finished));
          process.scrollIntoView({ block: 'center' });
          process.scrollTop = 0;
          await nextFrame();
          const trigger = process.querySelector('.dsh-timeline__reasoning-toggle');
          const panel = document.getElementById(trigger.getAttribute('aria-controls'));
          const outer = process.closest('.dsh-focused-turn__disclosure');
          const visibleHeight = () => {
            const box = panel.getBoundingClientRect();
            const viewport = process.getBoundingClientRect();
            return Math.max(0, Math.min(box.bottom, viewport.bottom) - Math.max(box.top, viewport.top));
          };
          async function sample(fraction) {
            trigger.click();
            await nextFrame();
            const animation = panel.getAnimations().find(animation => animation.transitionProperty === 'grid-template-rows');
            const duration = animation.effect.getTiming().duration;
            animation.pause();
            animation.currentTime = duration * fraction;
            const height = visibleHeight();
            animation.finish();
            await Promise.allSettled(panel.getAnimations().map(animation => animation.finished));
            await nextFrame();
            return height;
          }
          const opening = await sample(0.25);
          const opened = visibleHeight();
          const body = panel.querySelector('.dsh-timeline__reasoning-preview-content');
          body.scrollTop = body.scrollHeight;
          const reachedEnd = body.scrollTop > 0 && body.scrollHeight - body.clientHeight - body.scrollTop <= 1;
          body.scrollTop = 0;
          const closing = await sample(0.5);
          return {
            opened, opening: opening / opened, closing: closing / opened, reachedEnd,
            sameTiming: getComputedStyle(panel).transitionDuration === getComputedStyle(outer).transitionDuration &&
              getComputedStyle(panel).transitionTimingFunction === getComputedStyle(outer).transitionTimingFunction,
          };
        })()`)) as {
          opened: number
          opening: number
          closing: number
          reachedEnd: boolean
          sameTiming: boolean
        }
        expect(motion.opened).toBeGreaterThan(200)
        expect(motion.sameTiming).toBe(true)
        expect(motion.reachedEnd).toBe(true)
        expect(motion.opening).toBeGreaterThan(0.15)
        expect(motion.opening).toBeLessThan(0.7)
        expect(motion.closing).toBeGreaterThan(0.05)
        expect(motion.closing).toBeLessThan(0.5)
      }
      const checkStickyReasoning = async (): Promise<void> => {
        await evaluate(`(() => {
          const process = document.querySelector('.dsh-focused-turn__process:not([hidden])');
          process.scrollIntoView({ block: 'center' });
          process.scrollTop = 0;
        })()`)
        await settle()
        const start = (await evaluate(`(() => {
          const process = document.querySelector('.dsh-focused-turn__process:not([hidden])');
          const summary = process.closest('.dsh-focused-turn__group').querySelector('.dsh-focused-turn__summary');
          const header = process.querySelector('.dsh-timeline__reasoning-toggle');
          const top = process.getBoundingClientRect().top;
          const geometry = {
            gap: top - summary.getBoundingClientRect().bottom,
            padding: parseFloat(getComputedStyle(process).paddingBlockStart),
            offset: header.getBoundingClientRect().top - top,
          };
          header.click();
          return geometry;
        })()`)) as { gap: number; padding: number; offset: number }
        expect(start.gap).toBeLessThanOrEqual(0.5)
        expect(start.padding).toBe(0)
        await settle()
        const expanded = (await evaluate(`(() => {
          const process = document.querySelector('.dsh-focused-turn__process:not([hidden])');
          const header = process.querySelector('.dsh-timeline__reasoning-toggle');
          return header.getBoundingClientRect().top - process.getBoundingClientRect().top;
        })()`)) as number
        expect(Math.abs(expanded - start.offset)).toBeLessThanOrEqual(2)

        await evaluate("document.querySelector('.dsh-focused-turn__process:not([hidden])').scrollTop = 100")
        await settle()
        const sticky = (await evaluate(`(() => {
          const process = document.querySelector('.dsh-focused-turn__process:not([hidden])');
          const header = process.querySelector('.dsh-timeline__reasoning-toggle');
          const rect = header.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          const result = { offset: rect.top - process.getBoundingClientRect().top,
            hit: header.contains(hit), scrolled: process.scrollTop };
          header.click();
          return result;
        })()`)) as { offset: number; hit: boolean; scrolled: number }
        expect(sticky.scrolled).toBeGreaterThan(50)
        expect(Math.abs(sticky.offset)).toBeLessThanOrEqual(2)
        expect(sticky.hit).toBe(true)
        await settle()
        expect(
          await evaluate(
            "document.querySelector('.dsh-focused-turn__process:not([hidden]) .dsh-timeline__reasoning-toggle').getAttribute('aria-expanded')",
          ),
        ).toBe('false')
      }
      const checkToolHeader = async (): Promise<void> => {
        const shifts = (await evaluate(`(async () => {
          const process = document.querySelector('.dsh-focused-turn__process');
          await Promise.allSettled(process.getAnimations({ subtree: true }).map(animation => animation.finished));
          process.scrollTop = 0;
          await new Promise(requestAnimationFrame);
          const groups = [...process.querySelectorAll('.dsh-focused-tools__summary')].slice(0, 2);
          const shifts = {};
          async function check(trigger, label) {
            const header = trigger.closest('.dsh-tool-row__summary') ?? trigger;
            const geometry = () => {
              const { top, height } = header.getBoundingClientRect();
              return { top: top - process.getBoundingClientRect().top, height };
            };
            const before = geometry();
            let shift = 0;
            for (const expanded of [true, false]) {
              trigger.click();
              await new Promise(requestAnimationFrame);
              if (trigger.getAttribute('aria-expanded') !== String(expanded)) throw new Error(label);
              const sample = () => {
                const next = geometry();
                shift = Math.max(shift, Math.abs(next.top - before.top), Math.abs(next.height - before.height));
              };
              sample();
              const panel = document.getElementById(trigger.getAttribute('aria-controls'));
              await Promise.allSettled(panel.getAnimations().map(animation => animation.finished));
              sample();
            }
            shifts[label] = shift;
          }
          await check(groups[0], 'tool group');
          await check(groups[1], 'to-do group');
          groups[1].click();
          await new Promise(requestAnimationFrame);
          const todo = process.querySelector('.dsh-tool-row[data-tool="todo_write"]');
          if (todo === null) throw new Error('missing to-do tool');
          await Promise.allSettled(process.getAnimations({ subtree: true }).map(animation => animation.finished));
          await check(todo.querySelector('.dsh-tool-row__toggle'), 'to-do details');
          groups[1].click();
          return shifts;
        })()`)) as Record<string, number>
        for (const [label, shift] of Object.entries(shifts)) expect.soft(shift, label).toBeLessThanOrEqual(1)
        await evaluate(`(() => {
          const process = document.querySelector('.dsh-focused-turn__process');
          process.scrollTop = 0;
          process.querySelector('.dsh-focused-tools__summary').click();
        })()`)
        await settle()
        const before = (await evaluate(`(async () => {
          const process = document.querySelector('.dsh-focused-turn__process');
          await Promise.allSettled(process.getAnimations({ subtree: true }).map(animation => animation.finished));
          const row = process.querySelector('.dsh-focused-tools__body .dsh-tool-row');
          const header = row.querySelector('.dsh-tool-row__summary');
          const offset = header.getBoundingClientRect().top - row.getBoundingClientRect().top;
          header.querySelector('.dsh-tool-row__toggle').click();
          return offset;
        })()`)) as number
        await settle()
        const after = (await evaluate(`(async () => {
          const row = document.querySelector('.dsh-focused-tools__body .dsh-tool-row');
          const header = row.querySelector('.dsh-tool-row__summary');
          const details = row.querySelector('.dsh-tool-row__details');
          await Promise.allSettled(details.getAnimations().map(animation => animation.finished));
          return {
            offset: header.getBoundingClientRect().top - row.getBoundingClientRect().top,
            gap: details.getBoundingClientRect().top - header.getBoundingClientRect().bottom,
          };
        })()`)) as { offset: number; gap: number }
        expect(Math.abs(after.offset - before)).toBeLessThanOrEqual(2)
        expect(after.gap).toBeGreaterThanOrEqual(-1)
        await evaluate(`(() => {
          document.querySelector('.dsh-focused-tools__body .dsh-tool-row__toggle').click();
          document.querySelector('.dsh-focused-turn__process .dsh-focused-tools__summary').click();
        })()`)
      }
      const checkToolPreviews = async (): Promise<void> => {
        const results = (await evaluate(`(async () => {
          const process = document.querySelector('.dsh-focused-turn__process');
          const groups = process.querySelectorAll('.dsh-focused-tools__summary');
          const nextFrame = () => new Promise(requestAnimationFrame);
          async function waitForMotion() {
            await nextFrame();
            await Promise.allSettled(process.getAnimations({ subtree: true }).map(animation => animation.finished));
            await nextFrame();
          }
          const results = [];
          const foldHeights = {};
          async function check(scope, selector, label) {
            const button = scope.querySelector(selector);
            if (button === null) throw new Error('Missing ' + label);
            button.scrollIntoView({ block: 'center' });
            await nextFrame();
            button.focus({ preventScroll: true });
            const initiallyOpen = button.getAttribute('aria-expanded') === 'true';
            let trigger = button;
            for (const open of [!initiallyOpen, initiallyOpen]) {
              const before = trigger.getBoundingClientRect();
              const fold = document.getElementById(trigger.getAttribute('aria-controls'));
              const viewport = fold?.closest('[class$="preview__body"]');
              const fullBeforeClosing = !open && viewport ? fold.scrollHeight / viewport.clientHeight : 0;
              trigger.click();
              if (label.endsWith(' lines') || label.endsWith(' file')) {
                await nextFrame();
                const transition = fold.getAnimations().find(animation => animation.transitionProperty === 'grid-template-rows');
                if (!transition) throw new Error('Missing height transition for ' + label);
                if (label.endsWith(' lines')) {
                  transition.pause();
                  transition.currentTime = transition.effect.getTiming().duration * (open ? 0.25 : 0.5);
                  const progress = fold.getBoundingClientRect().height / viewport.clientHeight;
                  transition.finish();
                  await waitForMotion();
                  foldHeights[label + (open ? ' opens' : ' closes')] = {
                    progress, open, full: open ? fold.scrollHeight / viewport.clientHeight : fullBeforeClosing,
                  };
                }
              }
              await waitForMotion();
              trigger = scope.querySelector(selector);
              const after = trigger.getBoundingClientRect();
              results.push({ label: label + (open ? ' opens' : ' closes'),
                changed: trigger.getAttribute('aria-expanded') === String(open), focused: document.activeElement === trigger,
                shift: Math.max(Math.abs(after.top - before.top), Math.abs(after.height - before.height)) });
            }
          }
          await waitForMotion();
          for (const [index, toolName, preview] of [[0, 'read', 'code'], [2, 'grep', 'search'], [3, 'edit', 'diff'],
            [4, 'bash', 'terminal'], [5, 'web_search', null]]) {
            const group = groups[index];
            group.scrollIntoView({ block: 'center' });
            group.click();
            await waitForMotion();
            const tool = document.querySelector('[data-tool-call-id="t' + index + '"]');
            const toggle = '.dsh-tool-row__toggle';
            await check(tool, toggle, toolName + ' details');
            if (preview !== null) {
              tool.querySelector(toggle).click();
              await waitForMotion();
              await check(tool, '.dsh-tool-' + preview + '-preview__fold', preview + ' lines');
              if (preview === 'search') {
                await check(tool, '.dsh-tool-search-preview__file-header', 'search first file');
                await check(tool, '.dsh-tool-search-preview__file-header:has([title="src/last.ts"])', 'search last file');
              }
              tool.querySelector(toggle).click();
              await waitForMotion();
            }
            group.click();
            await waitForMotion();
          }
          return { results, foldHeights };
        })()`)) as {
          results: { label: string; changed: boolean; focused: boolean; shift: number }[]
          foldHeights: Record<string, { progress: number; open: boolean; full: number }>
        }
        for (const { label, changed, focused, shift } of results.results) {
          expect.soft(changed, label).toBe(true)
          expect.soft(focused, `${label} focus`).toBe(true)
          expect.soft(shift, `${label} position`).toBeLessThanOrEqual(1)
        }
        for (const [label, { progress, open, full }] of Object.entries(results.foldHeights)) {
          expect.soft(progress, label).toBeGreaterThan(open ? 0.1 : 0.02)
          expect.soft(progress, label).toBeLessThan(open ? 0.75 : 0.5)
          expect.soft(full, label).toBeGreaterThan(2)
        }
      }
      const checkDisclosureChevrons = async (): Promise<void> => {
        const indicators = (await evaluate(`(async () => {
          const nextFrame = () => new Promise(requestAnimationFrame);
          const chevron = '.dsh-disclosure-chevron';
          const usage = document.querySelector('.dsh-timeline__turn-usage-toggle');
          const turn = document.querySelector('.dsh-focused-turn__summary');
          const reading = [];
          async function waitForMotion() {
            await nextFrame();
            await Promise.allSettled(document.getAnimations().map(animation => animation.finished));
            await nextFrame();
          }
          async function check(label, trigger, host = trigger) {
            const arrow = host.querySelector(chevron);
            const style = getComputedStyle(arrow);
            const { transitionDuration: duration, transitionTimingFunction: easing, width, height } = style;
            const direction = () => style.transform === 'none' ? 0 : new DOMMatrixReadOnly(style.transform).b;
            const initiallyOpen = trigger.getAttribute('aria-expanded') === 'true';
            const start = direction();
            const samples = [];
            for (const open of [!initiallyOpen, initiallyOpen]) {
              trigger.click();
              await nextFrame();
              const animation = arrow.getAnimations().find(animation => animation.transitionProperty === 'transform');
              if (!animation) throw new Error('Missing rotation for ' + label);
              animation.pause();
              animation.currentTime = animation.effect.getTiming().duration / 2;
              const middle = direction();
              animation.finish();
              await waitForMotion();
              samples.push({ open, middle, end: direction(), sameArrow: host.querySelector(chevron) === arrow });
            }
            reading.push({ label, duration, easing, width, height, initiallyOpen, start, samples });
          }
          await waitForMotion();
          await check('Token usage', usage);
          await check('work log', turn);
          const process = document.querySelector('.dsh-focused-turn__process');
          await check('reasoning', process.querySelector('.dsh-timeline__reasoning-toggle'));
          await check('tool group', process.querySelectorAll('.dsh-focused-tools__summary')[2]);
          const searchGroup = process.querySelectorAll('.dsh-focused-tools__summary')[2];
          searchGroup.click();
          await waitForMotion();
          const search = process.querySelector('[data-tool-call-id="t2"] .dsh-tool-row__summary');
          const toggle = search.querySelector('.dsh-tool-row__toggle');
          await check('tool details', toggle, search);
          toggle.click();
          await waitForMotion();
          await check('search file', process.querySelector('.dsh-tool-search-preview__file-header'));
          toggle.click();
          searchGroup.click();
          await waitForMotion();
          return reading;
        })()`)) as {
          label: string
          duration: string
          easing: string
          width: string
          height: string
          initiallyOpen: boolean
          start: number
          samples: { open: boolean; middle: number; end: number; sameArrow: boolean }[]
        }[]
        const reference = indicators[0]!
        expect(Number.parseFloat(reference.duration)).toBeGreaterThan(0)
        for (const { label, duration, easing, width, height, initiallyOpen, start, samples } of indicators) {
          expect.soft({ duration, easing, width, height }, label).toEqual({
            duration: reference.duration,
            easing: reference.easing,
            width: '12px',
            height: '12px',
          })
          expect.soft(start, label).toBe(initiallyOpen ? 1 : 0)
          for (const { open, middle, end, sameArrow } of samples) {
            expect.soft(sameArrow, label).toBe(true)
            expect.soft(middle, label).toBeGreaterThan(0)
            expect.soft(middle, label).toBeLessThan(1)
            expect.soft(end, label).toBe(open ? 1 : 0)
          }
        }
        await send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        })
        const reduced = await evaluate(`(() => {
          const turn = document.querySelector('.dsh-focused-turn__summary');
          const arrow = turn.querySelector('.dsh-disclosure-chevron');
          const style = getComputedStyle(arrow);
          document.documentElement.dir = 'rtl';
          const opened = new DOMMatrixReadOnly(style.transform).b;
          const otherDirection = style.scale;
          document.documentElement.removeAttribute('dir');
          return { duration: style.transitionDuration, otherDirection, opened };
        })()`)
        await send('Emulation.setEmulatedMedia', { features: [] })
        expect(reduced).toEqual({ duration: '0s', otherDirection: '-1 1', opened: -1 })
      }
      const checkWebSearchGap = async (): Promise<void> => {
        await send('Emulation.setDeviceMetricsOverride', {
          width: 780,
          height: 600,
          deviceScaleFactor: 1,
          mobile: false,
        })
        const geometry = (await evaluate(`(async () => {
          const process = document.querySelector('.dsh-focused-turn__process');
          const group = process.querySelectorAll('.dsh-focused-tools__summary')[5];
          process.style.setProperty('--dsh-work-header-background', 'rgb(24, 34, 44)');
          process.style.setProperty('--dsh-surface-hover', 'rgb(49, 59, 69)');
          process.style.setProperty('--dsh-code-surface', 'rgb(95, 105, 115)');
          const nextFrame = () => new Promise(requestAnimationFrame);
          const waitForMotion = async () => {
            await nextFrame();
            await Promise.allSettled(process.getAnimations({ subtree: true }).map(animation => animation.finished));
            await nextFrame();
          };
          await nextFrame();
          group.scrollIntoView({ block: 'center' });
          group.click();
          await waitForMotion();
          const tool = process.querySelector('.dsh-tool-row[data-tool="web_search"]');
          const header = tool.querySelector('.dsh-tool-row__summary');
          const toggle = header.querySelector('.dsh-tool-row__toggle');
          const body = tool.closest('.dsh-focused-tools__body');
          const groupRow = group.closest('.dsh-focused-turn__process-content > div');
          const outerGap = groupRow.getBoundingClientRect().top - groupRow.previousElementSibling.getBoundingClientRect().bottom;
          const gap = () => header.getBoundingClientRect().top - group.getBoundingClientRect().bottom;
          const initialGap = gap();
          const collapsedRadius = getComputedStyle(header).borderRadius;
          toggle.click();
          await waitForMotion();
          const panel = document.getElementById(toggle.getAttribute('aria-controls'));
          for (let frame = 0; frame < 30 && panel.dataset.moving === 'true'; frame++) await nextFrame();
          if (panel.dataset.moving === 'true') throw new Error('Web search details are still moving');
          body.scrollTop = body.scrollHeight;
          await nextFrame();
          const preview = tool.querySelector('.dsh-tool-web-preview');
          const { top, right } = header.getBoundingClientRect();
          const gapHit = document.elementFromPoint(right - 40, top - initialGap / 2);
          return {
            outerGap, initialGap, scrolledGap: gap(), collapsedRadius, expandedRadius: getComputedStyle(header).borderRadius,
            previewBehindHeader: preview.getBoundingClientRect().top < top - initialGap,
            previewInGap: preview.contains(gapHit), top: Math.floor(top), right: Math.floor(right),
            heights: [innerHeight, process.clientHeight, body.clientHeight, body.scrollHeight, body.scrollTop, preview.clientHeight],
            positions: [group.getBoundingClientRect().bottom, body.getBoundingClientRect().top, top, preview.getBoundingClientRect().top],
          };
        })()`)) as {
          outerGap: number
          initialGap: number
          scrolledGap: number
          collapsedRadius: string
          expandedRadius: string
          previewBehindHeader: boolean
          previewInGap: boolean
          top: number
          right: number
        }
        const { top, right } = geometry
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: right - 40, y: top + 10 })
        await evaluate(`(async () => {
          const header = document.querySelector('.dsh-tool-row[data-tool="web_search"] .dsh-tool-row__summary');
          await new Promise(requestAnimationFrame);
          await Promise.allSettled(header.getAnimations().map(animation => animation.finished));
        })()`)
        const screenshot = await send('Page.captureScreenshot', { format: 'png' })
        const colors = await evaluate(`(async () => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + ${JSON.stringify(screenshot.data)};
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const pixels = canvas.getContext('2d');
          pixels.drawImage(image, 0, 0);
          return {
            corner: [...pixels.getImageData(${right - 1}, ${top + 1}, 1, 1).data],
            header: [...pixels.getImageData(${right - 40}, ${top + 2}, 1, 1).data],
          };
        })()`)
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 })
        await evaluate(`(() => {
          document.querySelector('.dsh-tool-row[data-tool="web_search"] .dsh-tool-row__toggle').click();
          const group = document.querySelectorAll('.dsh-focused-turn__process .dsh-focused-tools__summary')[5];
          group.click();
          const process = group.closest('.dsh-focused-turn__process');
          for (const property of ['--dsh-work-header-background', '--dsh-surface-hover', '--dsh-code-surface'])
            process.style.removeProperty(property);
        })()`)
        await send('Emulation.clearDeviceMetricsOverride')
        expect(geometry.previewBehindHeader, JSON.stringify(geometry)).toBe(true)
        expect.soft(geometry.initialGap).toBeCloseTo(geometry.outerGap)
        expect.soft(geometry.scrolledGap).toBeCloseTo(geometry.outerGap)
        expect.soft(geometry.previewInGap).toBe(false)
        expect.soft(Number.parseFloat(geometry.collapsedRadius)).toBeGreaterThan(0)
        expect.soft(geometry.expandedRadius).toBe(geometry.collapsedRadius)
        expect.soft(colors).toEqual({ corner: [24, 34, 44, 255], header: [49, 59, 69, 255] })
      }
      const showWorkLog = async (query: string): Promise<void> => {
        await send('Page.navigate', { url: `${origin}/__work_log_${process.pid}.html?${query}` })
        let ready = false
        for (let attempt = 0; attempt < 100 && !ready; attempt++) {
          await delay(50)
          try {
            ready = (await evaluate("Boolean(document.querySelector('.dsh-focused-turn__summary'))")) === true
          } catch {
            /* Navigation retires the previous execution context. */
          }
        }
        expect(ready).toBe(true)
        await check()
        await evaluate("document.querySelector('.dsh-focused-turn__summary').click()")
        await check()
      }
      for (const mode of ['compact', 'standard', 'detailed', 'verbose']) {
        await showWorkLog(`mode=${mode}`)
        if (mode === 'compact') {
          await checkWorkLogWheel()
          await checkReasoningMotion()
          await checkStickyReasoning()
          await checkToolHeader()
          await checkToolPreviews()
          await checkWebSearchGap()
        }
        for (let index = 0; index < 12; index++) {
          await evaluate(
            `(() => { const buttons = [...document.querySelectorAll('.dsh-focused-tools__summary')]; const button = buttons[Math.min(${index} * 3, buttons.length - 1)]; if (button && !button.disabled) button.click(); })()`,
          )
          await check()
        }
        await evaluate("document.querySelector('.dsh-focused-turn__summary').click()")
        await check()
        await send('Page.navigate', { url: `${origin}/__work_log_${process.pid}.html?mode=${mode}&stream=1` })
        let streamingReady = false
        for (let attempt = 0; attempt < 100 && !streamingReady; attempt++) {
          await delay(50)
          try {
            streamingReady =
              (await evaluate("Boolean(document.querySelector('.dsh-focused-turn__answer table'))")) === true
          } catch {
            /* Wait for the new document. */
          }
        }
        expect(streamingReady).toBe(true)
        const reply = (await evaluate(`(() => {
          const reply = [...document.querySelectorAll('.dsh-focused-turn__answer')].at(-1);
          return { inProcess: reply.closest('.dsh-focused-turn__process') !== null, height: reply.getBoundingClientRect().height, rows: reply.querySelectorAll('tbody tr').length };
        })()`)) as { inProcess: boolean; height: number; rows: number }
        expect(reply.inProcess).toBe(false)
        expect(reply.height).toBeGreaterThan(340)
        expect(reply.rows).toBe(40)
        await check()
      }
      await showWorkLog('mode=compact&chevrons=1')
      await checkDisclosureChevrons()
      {
        await send('Page.navigate', {
          url: `${origin}/__work_log_${process.pid}.html?completion=1`,
        })
        let completionReady = false
        for (let attempt = 0; attempt < 100 && !completionReady; attempt++) {
          await delay(50)
          try {
            completionReady =
              (await evaluate(
                `location.search.includes('completion=1') && typeof window.finishReply === 'function'`,
              )) === true
          } catch {
            /* Wait for the new document. */
          }
        }
        expect(completionReady).toBe(true)
        const continued = (await evaluate('window.continueConversation()')) as {
          x: number
          y: number
          top: number
        }
        const positions = [continued.top]
        for (let i = 0; i < 4; i++) {
          await send('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: continued.x,
            y: continued.y,
            deltaX: 0,
            deltaY: -48,
          })
          await delay(300)
          await evaluate("document.querySelector('.dsh-timeline').dispatchEvent(new Event('scroll'))")
          await delay(180)
          positions.push((await evaluate("document.querySelector('.dsh-timeline').scrollTop")) as number)
        }
        for (let i = 1; i < positions.length; i++)
          expect(positions[i - 1]! - positions[i]!, JSON.stringify(positions)).toBeGreaterThan(40)
        for (const remount of [false, true]) {
          for (const count of [5, 80]) {
            const gaps = (await evaluate(
              `window.openHistory(${JSON.stringify({ remount, count })})`,
            )) as number[]
            expect(Math.max(...gaps), JSON.stringify({ remount, count, gaps })).toBeLessThanOrEqual(2)
          }
        }
        await evaluate('window.beginReply({ work: false })')
        await delay(500)
        const burst = (await evaluate(`(() => {
            const viewport = document.querySelector('.dsh-timeline');
            const status = viewport.querySelector('.dsh-timeline__tail-footer');
            const canvas = viewport.querySelector('.dsh-timeline__canvas');
            const rect = viewport.getBoundingClientRect();
            const before = status.getBoundingClientRect().bottom;
            const block = document.createElement('div');
            block.style.height = '320px';
            canvas.lastElementChild.append(block);
            return { before, after: status.getBoundingClientRect().bottom,
              bottom: rect.top + viewport.clientTop + viewport.clientHeight,
              gap: viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop,
              x: rect.left + 20, y: rect.top + rect.height / 2 };
          })()`)) as { before: number; after: number; bottom: number; gap: number; x: number; y: number }
        expect(burst.gap).toBeGreaterThan(300)
        expect(Math.abs(burst.after - burst.before)).toBeLessThanOrEqual(1)
        expect(Math.abs(burst.after - burst.bottom)).toBeLessThanOrEqual(2)
        await send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: burst.x,
          y: burst.y,
          deltaX: 0,
          deltaY: -360,
        })
        await delay(200)
        expect(
          await evaluate(`(() => {
              const viewport = document.querySelector('.dsh-timeline');
              const status = viewport.querySelector('.dsh-timeline__tail-footer');
              return viewport.dataset.scrollFollow === 'free' &&
                status.getBoundingClientRect().top >= viewport.getBoundingClientRect().bottom;
            })()`),
        ).toBe(true)
        const readerBefore = (await evaluate("document.querySelector('.dsh-timeline').scrollTop")) as number
        await evaluate("window.finishReply({ order: 'late turn end' })")
        await delay(620)
        const readerAfter = (await evaluate(`(() => {
            const viewport = document.querySelector('.dsh-timeline');
            return { top: viewport.scrollTop, follow: viewport.dataset.scrollFollow };
          })()`)) as { top: number; follow: string }
        expect(readerAfter.follow).toBe('free')
        expect(Math.abs(readerAfter.top - readerBefore)).toBeLessThanOrEqual(1)
      }
      for (const scenario of [
        { order: 'async content resize', work: false, shortHistory: true },
        { order: 'async content resize', work: false },
        { order: 'last text before turn end', finalBatch: 10, shortHistory: true, work: false },
        { order: 'last text before turn end', finalBatch: 10, work: false, statusDuringTail: true },
        { order: 'together', shortHistory: true, work: false },
        { order: 'together', shortHistory: true },
        { order: 'status first' },
        { order: 'text first' },
        { order: 'late turn end' },
        { order: 'together', rich: true },
        { order: 'late turn end', rich: true, shortHistory: true },
        { order: 'together', rich: true, produced: true },
        { order: 'status first', finalBatch: 8 },
        { order: 'text first', finalBatch: 8 },
        { order: 'late turn end', work: false, usageMode: 'compact' },
        { order: 'late turn end', work: false },
      ]) {
        await evaluate(`window.beginReply(${JSON.stringify(scenario)})`)
        await delay(500)
        const samples = (await evaluate(`new Promise((resolve, reject) => {
          const frames = [];
          let started;
          const sample = (time) => {
            started ??= time;
            const viewport = document.querySelector('.dsh-timeline');
            const last = [...document.querySelectorAll('.dsh-timeline .dsh-markdown p')]
              .find(p => p.textContent === 'Stable line before the final batch.');
            if (!last) return reject(new Error('The measured reply line disappeared.'));
            const row = last.closest('.dsh-timeline__row');
            const footer = viewport.querySelector('.dsh-timeline__tail-footer');
            frames.push({ line: last.getBoundingClientRect().bottom, top: viewport.scrollTop,
              max: viewport.scrollHeight - viewport.clientHeight,
              gap: viewport.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom,
              footer: footer.getBoundingClientRect().height,
              usage: footer.querySelector('.dsh-timeline__turn-usage-toggle') !== null });
            if (frames.length === 1) window.finishReply(${JSON.stringify(scenario)});
            if (time - started < ${scenario.order === 'async content resize' ? 1550 : scenario.order === 'late turn end' || scenario.produced ? 900 : 520}) requestAnimationFrame(sample);
            else resolve(frames);
          };
          requestAnimationFrame(sample);
        })`)) as { line: number; top: number; max: number; gap: number; footer: number; usage: boolean }[]
        const initial = samples[0]!
        expect(initial.max - initial.top, JSON.stringify({ scenario, initial })).toBeLessThanOrEqual(2)
        const moves = samples.slice(1).map((frame, index) => ({
          pixelsUp: samples[index]!.line - frame.line - Math.max(0, frame.footer - initial.footer),
          frame,
        }))
        const largest = moves.reduce((a, b) => (a.pixelsUp >= b.pixelsUp ? a : b))
        expect(largest.pixelsUp, JSON.stringify({ scenario, largest })).toBeLessThan(
          scenario.finalBatch || scenario.order === 'async content resize' ? 65 : 25,
        )
        const final = samples.at(-1)!
        expect(final.max - final.top).toBeLessThanOrEqual(2)
        expect(final.usage).toBe(scenario.usageMode !== 'compact')
        const footerGrowth = final.footer - initial.footer
        if (scenario.usageMode === 'compact') expect(Math.abs(footerGrowth)).toBeLessThanOrEqual(1)
        else {
          expect(footerGrowth).toBeGreaterThan(1)
          expect(footerGrowth).toBeLessThan(initial.footer)
          expect(samples.some(({ footer }) => footer > initial.footer + 1 && footer < final.footer - 1)).toBe(
            true,
          )
        }
        if (scenario.order === 'async content resize') expect(final.max - initial.max).toBeGreaterThan(300)
        if (scenario.produced) {
          const files = await evaluate(`(() => {
            const list = document.querySelector('.dsh-timeline__produced-list');
            return { chips: list?.children.length, overflows: list?.scrollWidth > list?.clientWidth };
          })()`)
          expect(files).toEqual({ chips: 6, overflows: true })
        }
      }
      const split = (await evaluate('window.checkReplyPrepend()')) as {
        offsets: number[]
        readerShift: number
      }
      expect(Math.max(...split.offsets.map(Math.abs)), JSON.stringify(split)).toBeLessThanOrEqual(2)
      expect(Math.abs(split.readerShift)).toBeLessThanOrEqual(1)
      for (const count of [8, 80]) {
        const result = (await evaluate(`window.checkPrepend(${count})`)) as {
          offsets: number[]
          loads: number
          inset: number
        }
        expect(result.loads).toBe(1)
        expect(Math.max(...result.offsets.map(Math.abs)), JSON.stringify(result)).toBeLessThanOrEqual(2)
        expect(result.inset).toBeGreaterThanOrEqual(0)
      }
      const deliveryLayout = await evaluate(`(() => {
        window.showDeliveries(['index.html', 'seekview_templates_data.js', 'preview-light.png', 'README.md']);
        const list = document.querySelector('.dsh-timeline__presented-files');
        list.style.width = '960px';
        const rows = () => new Set([...list.children].map(item => item.offsetTop)).size;
        const wideRows = rows();
        list.style.width = '280px';
        const narrowRows = rows();
        window.showDeliveries(['long-name-'.repeat(15) + '.html']);
        const folder = list.querySelector('.dsh-timeline__presented-file-reveal');
        return {wideRows, wrapped: narrowRows > 1, fits: list.scrollWidth <= list.clientWidth,
          folderVisible: folder.offsetWidth >= 24 && folder.getBoundingClientRect().right <= list.getBoundingClientRect().right + 1};
      })()`)
      expect(deliveryLayout).toEqual({ wideRows: 1, wrapped: true, fits: true, folderVisible: true })
      await send('Browser.close')
    } finally {
      socket?.close()
      child?.kill()
      await server.close()
      await rm(fixture, { force: true })
      // Chromium may release its profile handles shortly after Browser.close.
      await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  },
)
