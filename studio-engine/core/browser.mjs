import { createRequire } from 'node:module'
import { isAbsolute } from 'node:path'
import { StudioError } from './util.mjs'

// Optional dependency only; never install, fetch or open a remote browser.
export async function launchBrowser() {
  const require = createRequire(import.meta.url)
  const external = process.env.STUDIO_PLAYWRIGHT_CORE
  if (external && !isAbsolute(external)) throw new StudioError('STUDIO_PLAYWRIGHT_CORE 必须是已安装的 playwright-core 包的绝对路径。', 'NO_BROWSER')
  let chromium
  try { ({ chromium } = require(external || 'playwright-core')) }
  catch { throw new StudioError('未找到可选的 playwright-core。请在工具包目录运行 npm install --no-save playwright-core，或用 STUDIO_PLAYWRIGHT_CORE 指向现有包；另需本机 Chrome 或 Edge。', 'NO_BROWSER') }
  const errors = []
  for (const channel of ['chrome', 'msedge']) {
    try {
      const browser = await chromium.launch({ channel, headless: true, chromiumSandbox: true })
      return { browser, name: channel === 'chrome' ? 'Google Chrome' : 'Microsoft Edge' }
    } catch (error) { errors.push(`${channel}: ${error.message.split('\n')[0]}`) }
  }
  throw new StudioError(`试玩/转换 SVG 需要可启动的本机 Chrome 或 Edge：${errors.join('; ')}`, 'NO_BROWSER')
}
