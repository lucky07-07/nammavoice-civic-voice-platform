import assert from 'node:assert/strict'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const work = fileURLToPath(new URL('../.work/', import.meta.url))
const capture = resolve(work, 'capture')
const input = new URL(process.env.CAPTURE_URL ?? 'http://127.0.0.1:3000')
const backend = process.env.CAPTURE_API_ORIGIN ? new URL(process.env.CAPTURE_API_ORIGIN) : null
const localHosts = ['localhost', '127.0.0.1', '[::1]']
assert(localHosts.includes(input.hostname), 'Use a disposable local app and database for capture.')
assert(!backend || localHosts.includes(backend.hostname), 'Use a local backend for capture.')
const regional = resolve(work, 'microphone.wav')
await readFile(regional)
await mkdir(capture, {recursive: true})

const viewport = {width: 1280, height: 720}
const browser = await chromium.launch({
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--use-file-for-fake-audio-capture=' + regional,
    '--enable-unsafe-swiftshader',
  ],
})
const nav = (page, name) => page.getByRole('navigation').getByRole('button', {name, exact: true})
const action = (page, name) => page.getByRole('button', {name, exact: true})
const view = async (locator) => {
  await locator.waitFor({state: 'visible'})
  await locator.evaluate((node) => node.scrollIntoView({behavior: 'smooth', block: 'center'}))
}
const pause = (page, ms) => page.waitForTimeout(ms)
const screenshot = (page, name) => page.screenshot({path: resolve(capture, name + '.png')})
const waitApi = (page, route, method = 'GET') => page.waitForResponse((result) =>
  new URL(result.url()).pathname === route && result.request().method() === method, {timeout: 45000})
const getJSON = async (response) => {
  if (!response.ok()) throw new Error(new URL(response.url()).pathname + ' returned HTTP ' + response.status() + ': ' + (await response.text()).slice(0, 300))
  return response.json()
}

async function shoot(name, perform) {
  const context = await browser.newContext({
    viewport,
    permissions: ['microphone'],
    reducedMotion: 'reduce',
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    recordVideo: {dir: capture, size: viewport},
  })
  if (backend) {
    // All requests are passed through to the configured real local API.
    await context.route('**/api/**', async (route) => {
      const original = new URL(route.request().url())
      const target = new URL(original.pathname.slice('/api'.length) + original.search, backend)
      const upstream = await route.fetch({url: target.href})
      await route.fulfill({response: upstream})
    })
  }
  const page = await context.newPage()
  const video = page.video()
  let successful = false
  try {
    const capabilities = waitApi(page, '/api/voice/capabilities')
    await page.goto(input.href, {waitUntil: 'domcontentloaded'})
    const actual = await getJSON(await capabilities)
    await page.evaluate(() => document.fonts.ready)
    await perform(page, actual)
    successful = true
  } finally {
    await context.close()
    if (successful) await video.saveAs(resolve(capture, name + '.webm'))
    await video.delete()
  }
}

const evidence = {}
try {
  await shoot('report', async (page, capabilities) => {
    assert(capabilities.stt.enabled, 'Bodhan STT must be configured for the voice recording.')
    await pause(page, 1500)
    await action(page, 'Start recording').click()
    await action(page, 'Stop recording').waitFor()
    await pause(page, 5450)
    const recognition = waitApi(page, '/api/voice/transcribe', 'POST')
    const create = waitApi(page, '/api/voice/chat', 'POST'); create.catch(() => {})
    await action(page, 'Stop recording').click()
    const result = await getJSON(await recognition)
    assert.equal(result.language, 'kn')
    assert.equal(result.provider, 'bodhan-indic-transcribe')
    assert(result.transcript.trim())
    const outcome = await getJSON(await create)
    assert(outcome.complaint?.ticket_id, 'Transcription did not create a ticket: ' + result.transcript)
    assert.equal(outcome.complaint.category, 'pothole_road_damage')
    assert(outcome.complaint.location_text, 'Ticket must preserve a reported location.')
    evidence.report = {
      provider: result.provider,
      language: result.language,
      transcript: result.transcript,
      ticket: outcome.complaint.ticket_id,
      category: outcome.complaint.category,
      reasoning: outcome.agent_available ? outcome.agent_model : 'keyword fallback',
    }
    const ticket = page.getByText(outcome.complaint.ticket_id, {exact: true}).first()
    await view(ticket)
    await pause(page, 1200)
    await screenshot(page, 'report')
    await pause(page, 9000)
  })

  await shoot('duplicates', async (page) => {
    const clusters = waitApi(page, '/api/clusters')
    await nav(page, 'desk').click()
    await getJSON(await clusters)
    const pair = page.getByRole('button', {name: /2 reports/}).first()
    await view(pair)
    await pause(page, 2300)
    await pair.click()
    const distanceLabel = page.getByText(/2 reports within 30 m/).first()
    await view(distanceLabel)
    await pause(page, 5300)
    await screenshot(page, 'duplicates')
    const merge = page.waitForResponse((result) =>
      /\/api\/clusters\/[^/]+\/merge$/.test(new URL(result.url()).pathname) &&
      result.request().method() === 'POST')
    await action(page, 'merge as one problem').click()
    const merged = await getJSON(await merge)
    assert.equal(merged.merged, true)
    assert.equal(merged.member_count, 2)
    await page.getByText(/each citizen can still track their own ticket/s).waitFor()
    evidence.duplicate = {members: merged.member_count, radius_metres: 30, merged: merged.merged}
    await pause(page, 6200)
  })

  await shoot('tracker', async (page) => {
    const field = page.getByRole('textbox', {name: 'Ticket number'})
    await view(field)
    await pause(page, 1400)
    await field.pressSequentially(evidence.report.ticket, {delay: 60})
    const lookup = waitApi(page, '/api/complaints/ticket/' + evidence.report.ticket)
    await action(page, 'track').click()
    const ticket = await getJSON(await lookup)
    assert.equal(ticket.ticket_id, evidence.report.ticket)
    await view(page.getByText(evidence.report.ticket, {exact: true}))
    evidence.tracker = {ticket: ticket.ticket_id, status: ticket.status}
    await pause(page, 1400)
    await screenshot(page, 'tracker')
    await pause(page, 5800)
  })

  await shoot('desk', async (page) => {
    const stats = waitApi(page, '/api/complaints/stats')
    await nav(page, 'desk').click()
    const metrics = await getJSON(await stats)
    assert(metrics.total >= 10)
    const map = page.locator('.leaflet-container').first()
    await map.waitFor({state: 'visible'})
    await pause(page, 2600)
    await view(map)
    await pause(page, 3000)
    await screenshot(page, 'desk')
    await view(page.getByRole('button', {name: new RegExp(evidence.report.ticket)}))
    await page.getByRole('button', {name: new RegExp(evidence.report.ticket)}).click()
    await pause(page, 3800)
    evidence.desk = {tickets: metrics.total}
  })
  await writeFile(resolve(capture, 'verification.json'), JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence, null, 2))
} finally {
  await browser.close()
}