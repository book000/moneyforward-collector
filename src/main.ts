import fs from 'node:fs'
import puppeteer, { Page } from 'puppeteer-core'
import { ErrorReporter, Logger } from '@book000/node-utils'
import {
  cf,
  Config,
  mkdirs,
  saveAllCsv,
  saveAllTsv,
  saveLoginFailure,
} from '#/collect'
import { buildLaunchOptions } from '#/launch-options'
import { isSignInPage } from '#/login-state'

/** 出力先のディレクトリ。環境変数 `DATA_DIR`（未設定または空文字列なら `/data`）。 */
// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- 空文字列も未設定として扱う
const DATA_DIR = process.env.DATA_DIR || '/data'

/**
 * MoneyForward にログインする。
 * 固定待機を挟みながらフォームへ入力して送信する。
 * サインインページが表示されない場合（永続化したセッションが有効な場合）はログイン済みとして何もしない。
 * 失敗したときは、その時点の画面を保存してから元の例外を再スローする。
 *
 * @param config 設定
 * @param page ページ
 */
async function login(config: Config, page: Page) {
  const logger = Logger.configure('login')
  logger.info('login()')
  try {
    const url = config.moneyforward.base_url
    await page.goto(`${url}/users/sign_in`)
    await new Promise((resolve) => setTimeout(resolve, 3000))

    const hasEmailField =
      (await page.$('#sign_in_session_service_email')) !== null
    if (!isSignInPage(page.url(), hasEmailField)) {
      logger.info('Already logged in, skipping sign in')
      return
    }

    const mailAddress = config.moneyforward.mail_address
    const password = config.moneyforward.password

    await page
      .waitForSelector('#sign_in_session_service_email', {
        visible: true,
      })
      .then((element) => element?.type(mailAddress))
    await page
      .waitForSelector('#sign_in_session_service_password', {
        visible: true,
      })
      .then((element) => element?.type(password))
    await new Promise((resolve) => setTimeout(resolve, 1000))
    await page
      .waitForSelector('#login-btn-sumit', {
        visible: true,
      })
      .then((element) => element?.click())
    await new Promise((resolve) => setTimeout(resolve, 3000))
  } catch (error) {
    await saveLoginFailure(config, page, { dataDir: DATA_DIR })
    throw error
  }
}

/**
 * 設定を読み込み、ログインから収集、集約ファイルの保存までを実行する。
 * 設定ファイルのパスは環境変数 `CONFIG_PATH`（未設定時は `config.json`）で指定する。
 */
async function main() {
  const logger = Logger.configure('main')
  logger.info('main()')
  const configPath = process.env.CONFIG_PATH ?? 'config.json'
  const config: Config = JSON.parse(fs.readFileSync(configPath, 'utf8'))

  config.moneyforward.base_url ??= 'https://moneyforward.com'

  mkdirs(DATA_DIR)

  const puppeteerOptions = buildLaunchOptions(process.env, config.puppeteer)

  if (config.proxy?.server) {
    puppeteerOptions.args?.push('--proxy-server=' + config.proxy.server)
  }

  const browser = await puppeteer.launch(puppeteerOptions)
  const page = await browser.newPage()
  await page.setUserAgent({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:70.0) Gecko/20100101 Firefox/70.0',
  })
  if (config.proxy?.username && config.proxy.password) {
    logger.info('Login proxy')
    await page.authenticate({
      username: config.proxy.username,
      password: config.proxy.password,
    })
    logger.info('Login proxy... done')
  }

  await login(config, page)
  await cf(config, page, { dataDir: DATA_DIR })

  await browser.close()

  saveAllCsv(DATA_DIR)
  saveAllTsv(DATA_DIR)
}

;(async () => {
  const logger = Logger.configure('main')
  try {
    await main()
  } catch (error) {
    logger.error('main() error', error as Error)
    // SENTRY_DSN が設定されている場合、GlitchTip へタグ付きでエラーを送信する
    ErrorReporter.captureException(error as Error, { phase: 'main' })
    // eslint-disable-next-line unicorn/no-process-exit
    process.exit(1)
  }
})()
