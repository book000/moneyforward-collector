import { LaunchOptions } from 'puppeteer-core'

const DEFAULT_EXECUTABLE_PATH = '/usr/bin/chromium-browser'

/**
 * Puppeteer の起動オプションを組み立てる。
 * 優先順位は「既定値 < 環境変数 < `puppeteerConfig`」。空文字列の環境変数は未設定として扱う。
 *
 * @param env `CHROMIUM_PATH`（Chromium のパス）と `USER_DATA_BASE`（`userDataDir`）を持つ環境変数
 * @param puppeteerConfig 設定ファイルの `puppeteer`。浅く展開するため、`args` を指定すると既定の引数は置き換わる
 * @returns 起動オプション。既定の `args` は呼び出しごとに新しい配列。`puppeteerConfig.args` を指定した場合は、その配列をそのまま返す
 */
export function buildLaunchOptions(
  env: { CHROMIUM_PATH?: string; USER_DATA_BASE?: string },
  puppeteerConfig?: Record<string, unknown>
): LaunchOptions {
  const userDataDir = env.USER_DATA_BASE
  return {
    headless: true,
    slowMo: 100,
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- 空文字列も未設定として扱う
    executablePath: env.CHROMIUM_PATH || DEFAULT_EXECUTABLE_PATH,
    ...(userDataDir && { userDataDir }),
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--no-first-run',
      '--no-zygote',
      '--disable-gpu',
    ],
    ...puppeteerConfig,
  }
}
