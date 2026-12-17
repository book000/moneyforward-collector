import fs from 'node:fs'
import path from 'node:path'
import { Logger } from '@book000/node-utils'
import { dropOverlappedRows, PeriodRows } from '#/aggregate'
import {
  Delimiter,
  parseRows,
  serializeRows,
  serializeSpreadsheetRows,
} from '#/csv'
import { toAbsoluteUrls } from '#/html'
import {
  isOldestPeriod,
  isPeriodChanged,
  isPeriodContaining,
  judgeAfterTimeout,
} from '#/period'

/**
 * `CONFIG_PATH` で指定する JSON 設定ファイルの形式。
 */
export interface Config {
  moneyforward: {
    base_url?: string
    mail_address: string
    password: string
  }
  proxy?: {
    server: string
    username?: string
    password?: string
  }
  puppeteer?: Record<string, unknown>
}

/**
 * 収集処理が使うページ上の要素の最小集合。
 * Puppeteer の `ElementHandle` が代入できる。
 */
export interface CollectorElement {
  $$(selector: string): Promise<CollectorElement[]>
  evaluate<R>(fn: (element: any) => R): Promise<R>
  click(): Promise<void>
}

/**
 * 収集処理が使うページ操作の最小集合。
 * Puppeteer の `Page` が代入できる。テストではフェイクに差し替える。
 */
export interface CollectorPage {
  goto(url: string): Promise<unknown>
  $(selector: string): Promise<CollectorElement | null>
  $eval<R>(selector: string, fn: (element: any) => R): Promise<R>
  waitForSelector(
    selector: string,
    options: { visible: boolean }
  ): Promise<CollectorElement | null>
  screenshot(options: {
    path: `${string}.png`
    fullPage: boolean
  }): Promise<unknown>
}

/** 待機と現在時刻。テストでは仮想時計に差し替える。 */
export interface Clock {
  /** 現在時刻（ミリ秒）。 */
  now(): number
  /** 指定したミリ秒だけ待つ。 */
  sleep(ms: number): Promise<void>
}

/** 実際の時計。 */
export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

/** 収集処理の実行環境。 */
export interface CollectOptions {
  /** 出力先のディレクトリ。 */
  dataDir: string
  /** 待機と現在時刻。省略時は {@link realClock}。 */
  clock?: Clock
}

/**
 * 取引明細テーブルの各セルのテキストを行ごとに取得する。
 * セルのテキストは前後の空白と改行を取り除く。
 * セル内部の改行は、1 レコード 1 行を保つため `\n`（バックスラッシュと n）へ置換する。
 *
 * @param page ページ
 * @returns 行データ。テーブルが存在しない場合は null
 */
async function getTableRows(page: CollectorPage) {
  const table = await page.$('table#cf-detail-table')
  if (!table) {
    return null
  }
  const result: string[][] = []
  const rows = await table.$$('tr')
  for (const row of rows) {
    const cells = await row.$$('th, td')
    const values: string[] = []
    for (const cell of cells) {
      const textContent =
        (await cell.evaluate(
          (element: { textContent: string | null }) => element.textContent
        )) ?? ''
      values.push(textContent.trim().replaceAll('\n', String.raw`\n`))
    }
    result.push(values)
  }
  return result
}

/**
 * 取引明細テーブルを CSV 文字列へ変換する。
 *
 * @param page ページ
 * @returns CSV 文字列。テーブルが存在しない場合は null
 */
async function toCSV(page: CollectorPage) {
  const logger = Logger.configure('toCSV')
  logger.info('toCSV()')
  const rows = await getTableRows(page)
  return rows ? serializeRows(rows, ',') : null
}

/**
 * 取引明細テーブルを TSV 文字列へ変換する。
 *
 * @param page ページ
 * @returns TSV 文字列。テーブルが存在しない場合は null
 */
async function toTSV(page: CollectorPage) {
  const logger = Logger.configure('toTSV')
  logger.info('toTSV()')
  const rows = await getTableRows(page)
  return rows ? serializeRows(rows, '\t') : null
}

/**
 * 表示中のページのスクリーンショットと HTML を、`dataDir` 配下の `screenshot/<name>.png`、`html/<name>.html` へ保存する。
 * HTML は `href` と `src` を絶対 URL に書き換える。
 *
 * @param page ページ
 * @param baseUrl 絶対 URL の基準。未設定なら例外を投げる
 * @param dataDir 出力先のディレクトリ
 * @param name 拡張子を除いたファイル名
 */
async function savePageSnapshot(
  page: CollectorPage,
  baseUrl: string | undefined,
  dataDir: string,
  name: string
) {
  if (baseUrl === undefined) {
    throw new Error('moneyforward.base_url is not set')
  }
  await page.screenshot({
    path: path.join(dataDir, 'screenshot', `${name}.png`) as `${string}.png`,
    fullPage: true,
  })
  const html = toAbsoluteUrls(
    await page.$eval(
      'html',
      // 稼働中の Chromium 124 には Element の getHTML メソッドがない
      // eslint-disable-next-line unicorn/prefer-dom-node-html-methods
      (element: { innerHTML: string }) => element.innerHTML
    ),
    baseUrl
  )
  fs.writeFileSync(path.join(dataDir, 'html', `${name}.html`), html)
}

/**
 * 表示中の期間の取引明細を CSV、TSV、スクリーンショット、HTML として `dataDir` 配下へ保存する。
 * ファイル名は `YYYYMMDD - YYYYMMDD`（表示期間の開始日と終了日）。
 *
 * @param config 設定
 * @param page ページ
 * @param options 出力先
 */
export async function save(
  config: Config,
  page: CollectorPage,
  options: CollectOptions
) {
  const { dataDir } = options
  const logger = Logger.configure('save')
  logger.info('save()')
  const dateText = await page.$eval(
    '.fc-header-title h2',
    (element: { textContent: string | null }) => element.textContent
  )
  if (!dateText) {
    return
  }
  const dates = dateText.split(' - ')
  const startDate = new Date(dates[0])
  logger.info(`startDate: ${startDate.toString()}`)
  const endDate = new Date(dates[1])
  logger.info(`endDate: ${endDate.toString()}`)
  const filename = `${startDate.getFullYear()}${(startDate.getMonth() + 1)
    .toString()
    .padStart(2, '0')}${startDate
    .getDate()
    .toString()
    .padStart(2, '0')} - ${endDate.getFullYear()}${(endDate.getMonth() + 1)
    .toString()
    .padStart(2, '0')}${endDate.getDate().toString().padStart(2, '0')}`
  const csv = await toCSV(page)
  if (csv) {
    fs.writeFileSync(path.join(dataDir, 'csv', `${filename}.csv`), csv)
    fs.writeFileSync(
      path.join(dataDir, 'spreadsheet', 'csv', `${filename}.csv`),
      serializeSpreadsheetRows(parseRows(csv, ','), ',', 3)
    )
  }
  const tsv = await toTSV(page)
  if (tsv) {
    fs.writeFileSync(path.join(dataDir, 'tsv', `${filename}.tsv`), tsv)
    fs.writeFileSync(
      path.join(dataDir, 'spreadsheet', 'tsv', `${filename}.tsv`),
      serializeSpreadsheetRows(parseRows(tsv, '\t'), '\t', 3)
    )
  }
  await savePageSnapshot(page, config.moneyforward.base_url, dataDir, filename)
}

/**
 * ログインに失敗したときの画面を、`login-failed-YYYYMMDD-HHmmss`（ローカル時刻）の名前で保存する。
 * 保存に失敗しても例外は投げず、警告ログだけを出す。呼び出し元が本来の例外を隠さずに再スローできるようにするため。
 *
 * @param config 設定
 * @param page ページ
 * @param options 出力先と時計
 */
export async function saveLoginFailure(
  config: Config,
  page: CollectorPage,
  options: CollectOptions
) {
  const logger = Logger.configure('saveLoginFailure')
  const { dataDir, clock = realClock } = options
  const at = new Date(clock.now())
  const two = (value: number) => value.toString().padStart(2, '0')
  const name = `login-failed-${at.getFullYear()}${two(at.getMonth() + 1)}${two(
    at.getDate()
  )}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`
  try {
    await savePageSnapshot(page, config.moneyforward.base_url, dataDir, name)
    logger.info(`Saved ${name}.png and ${name}.html`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    logger.warn(`Failed to save login failure page: ${reason}`)
  }
}

/** 前の期間へ移動した後、期間の見出しが切り替わるのを待つ上限（ミリ秒）。 */
const PERIOD_CHANGE_TIMEOUT_MS = 30_000

/**
 * プレミアムモーダルが開いているかを返す。
 * 1 年より前の期間を表示すると、前の期間ボタンは無効にならず、このモーダルが開いてボタンを覆う。
 *
 * @param page ページ
 * @returns 開いていれば true。モーダルの要素がなければ false
 */
async function isPremiumModalOpen(page: CollectorPage) {
  const modal = await page.$('#js-premium-modal')
  return (
    (await modal?.evaluate(
      (element: { classList: { contains(token: string): boolean } }) =>
        element.classList.contains('in')
    )) ?? false
  )
}

/** 最古の期間に到達した理由ごとのログ。 */
const OLDEST_REACHED_LOGS = {
  'button-disabled': 'Previous period button is disabled. Reached the oldest.',
  'premium-modal': 'Premium modal is open. Reached the oldest.',
} as const

/**
 * 期間の見出しを読み取る。
 *
 * @param page ページ
 * @returns 見出しのテキスト。取得できなければ null
 */
async function readHeading(page: CollectorPage) {
  return page.$eval(
    '.fc-header-title h2',
    (element: { textContent: string | null }) => element.textContent
  )
}

/**
 * 期間の見出しが条件を満たすのを、タイムアウトまで待つ。
 *
 * @param page ページ
 * @param predicate 見出しが目的の状態かの判定
 * @param clock 待機と現在時刻
 * @returns 条件を満たしたら true、{@link PERIOD_CHANGE_TIMEOUT_MS} 以内に満たさなければ false
 */
async function waitForHeading(
  page: CollectorPage,
  predicate: (heading: string | null) => boolean,
  clock: Clock
) {
  const deadline = clock.now() + PERIOD_CHANGE_TIMEOUT_MS
  while (clock.now() < deadline) {
    if (predicate(await readHeading(page))) {
      return true
    }
    await clock.sleep(500)
  }
  return false
}

/**
 * 前の期間ボタンが、いま無効かを 1 回だけ読む。
 *
 * @param page ページ
 * @returns 無効なら true
 */
async function readPreviousButtonDisabled(page: CollectorPage) {
  return page.$eval(
    'button.fc-button-prev',
    (element: {
      disabled: boolean
      getAttribute(name: string): string | null
      classList: { contains(token: string): boolean }
    }) =>
      element.disabled ||
      element.getAttribute('aria-disabled') === 'true' ||
      element.classList.contains('fc-state-disabled')
  )
}

/**
 * 前の期間ボタンが、{@link PERIOD_CHANGE_TIMEOUT_MS} を通して無効のままかを返す。
 * 読み込み中の一時的な無効状態を最古の期間と誤判定しないため、1 回の読み取りでは確定しない。
 * 最初の読み取りで有効なら、待たずに false を返す。
 *
 * @param page ページ
 * @param clock 待機と現在時刻
 * @returns 期間を通して無効なら true、途中で有効になったら false
 */
async function isPreviousButtonDisabledThroughout(
  page: CollectorPage,
  clock: Clock
) {
  if (!(await readPreviousButtonDisabled(page))) {
    return false
  }
  const deadline = clock.now() + PERIOD_CHANGE_TIMEOUT_MS
  while (clock.now() < deadline) {
    await clock.sleep(500)
    if (!(await readPreviousButtonDisabled(page))) {
      Logger.configure('isPreviousButtonDisabledThroughout').warn(
        `Previous period button was disabled temporarily and became enabled again (heading: "${await readHeading(page)}")`
      )
      return false
    }
  }
  return true
}

/**
 * 最古の期間に到達したと判断した後、表示中の見出しが最古の期間であることを確かめる。
 *
 * @param page ページ
 * @param clock 待機と現在時刻
 * @throws 見出しが最古の期間でない場合（途中の期間での誤判定）
 */
async function assertOldestPeriod(page: CollectorPage, clock: Clock) {
  const heading = await readHeading(page)
  if (!isOldestPeriod(heading, clock.now())) {
    throw new Error(
      `Previous period button looked oldest but the heading is not the oldest period (heading: "${heading}", now: ${new Date(clock.now()).toISOString()})`
    )
  }
}

/**
 * 最古の期間に到達した理由を返す。ボタンが無効のままなら、モーダルが開いていても `button-disabled` を優先する。
 *
 * @param page ページ
 * @param clock 待機と現在時刻
 * @returns 到達した理由。到達していなければ null
 */
async function isOldestReached(page: CollectorPage, clock: Clock) {
  if (await isPreviousButtonDisabledThroughout(page, clock)) {
    return 'button-disabled'
  }
  return (await isPremiumModalOpen(page)) ? 'premium-modal' : null
}

/**
 * 最新の期間（今日を含む期間）を表示する。
 * 前回の実行が終了した期間が Cookie で引き継がれるため、最新の期間が表示されていなければ今月ボタンで戻る。
 *
 * @param page ページ
 * @param clock 待機と現在時刻
 * @throws {@link PERIOD_CHANGE_TIMEOUT_MS} 以内に最新の期間が表示されなかった場合
 */
async function moveToLatestPeriod(page: CollectorPage, clock: Clock) {
  const logger = Logger.configure('moveToLatestPeriod')
  const isLatest = (heading: string | null) =>
    isPeriodContaining(heading, clock.now())
  if (isLatest(await readHeading(page))) {
    return
  }
  await page
    .waitForSelector('button.fc-button-today', { visible: true })
    .then((element) => element?.click())
  if (!(await waitForHeading(page, isLatest, clock))) {
    throw new Error(
      `Latest period was not displayed within ${PERIOD_CHANGE_TIMEOUT_MS} ms (heading: "${await readHeading(page)}", now: ${new Date(clock.now()).toISOString()})`
    )
  }
  logger.info(`Moved to the latest period: ${await readHeading(page)}`)
}

/**
 * 家計簿の画面を開いて最新の期間へ移動し、最古の期間に到達するまで前の期間へ遡りながら各期間を保存する。
 * 前の期間ボタンが {@link PERIOD_CHANGE_TIMEOUT_MS} を通して無効のままか、プレミアムモーダルが開くか、ボタンが有効なまま見出しが切り替わらず、
 * かつ見出しが最古の期間（開始日が今日の 1 年前以前）であれば、最古の期間として正常終了する。
 * 見出しが `Loading...` のままなど、最古の期間と判断できない場合、または最古と判断しても見出しが最古の期間でない場合は、収集失敗として例外を投げる。
 *
 * @param config 設定
 * @param page ページ
 * @param options 出力先と時計
 * @throws 開始時に {@link PERIOD_CHANGE_TIMEOUT_MS} 以内に最新の期間が表示されなかった場合、
 * または遡りの途中で {@link PERIOD_CHANGE_TIMEOUT_MS} 以内に見出しが切り替わらず、最古の期間とも判断できなかった場合、
 * または最古と判断した時点の見出しが最古の期間でなかった場合
 */
export async function cf(
  config: Config,
  page: CollectorPage,
  options: CollectOptions
) {
  const clock = options.clock ?? realClock
  const logger = Logger.configure('cf')
  logger.info('cf()')
  const url = config.moneyforward.base_url
  await page.goto(`${url}/cf`)
  await clock.sleep(3000)
  await moveToLatestPeriod(page, clock)

  while (true) {
    const before = await page.$eval(
      '.fc-header-title h2',
      (element: { textContent: string | null }) => element.textContent
    )
    logger.info(`before: ${before}`)

    await save(config, page, options)

    await clock.sleep(5000)
    const previousElement = await page.$('button.fc-button-prev')
    await previousElement?.evaluate((element: { scrollIntoView(): void }) => {
      element.scrollIntoView()
    })
    await clock.sleep(2000)
    const reachedBeforeClick = await isOldestReached(page, clock)
    if (reachedBeforeClick) {
      await assertOldestPeriod(page, clock)
      logger.info(OLDEST_REACHED_LOGS[reachedBeforeClick])
      break
    }
    await page
      .waitForSelector('button.fc-button-prev', {
        visible: true,
      })
      .then((element) => element?.click())
    if (
      !(await waitForHeading(
        page,
        (heading) => isPeriodChanged(before, heading),
        clock
      ))
    ) {
      const reachedAfterClick = await isOldestReached(page, clock)
      if (reachedAfterClick) {
        await assertOldestPeriod(page, clock)
        logger.info(OLDEST_REACHED_LOGS[reachedAfterClick])
        break
      }
      const current = await readHeading(page)
      const result = judgeAfterTimeout(before, current)
      if (result === 'oldest') {
        await assertOldestPeriod(page, clock)
        logger.info(
          `Heading did not change within ${PERIOD_CHANGE_TIMEOUT_MS} ms: ${before}. Reached the oldest.`
        )
        break
      }
      if (result !== 'changed') {
        throw new Error(
          `Heading did not change to a new period within ${PERIOD_CHANGE_TIMEOUT_MS} ms (before: "${before}", current: "${current}", result: ${result})`
        )
      }
    }
    logger.info(`Heading changed from: ${before}`)
    await clock.sleep(5000)
  }
}

/**
 * 明細の月日に年を補う。
 * ファイル名の日付が 12 月で明細が 1 月の場合のみ、翌年とみなす。
 * 例: filedate が 20201210 で monthDay が 01/01(金) なら 2021、filedate が 20210210 なら monthDay に関わらず 2021。
 *
 * @param filedate ファイル名の先頭の日付（YYYYMMDD）
 * @param monthDay 明細の月日（MM/DD(曜日)）
 * @returns 年（4 桁の文字列）
 */
export function getYear(filedate: string, monthDay: string) {
  const year = filedate.slice(0, 4)

  return filedate.slice(4, 6) === '12' && monthDay.startsWith('01')
    ? String(Number(year) + 1)
    : year
}

/**
 * 収集済みの CSV/TSV ファイルを集約して、1 つのファイルに保存する。
 *
 * @param directory 収集済みファイルのディレクトリ
 * @param extension 対象ファイルの拡張子（ドット付き）
 * @param delimiter 区切り文字
 * @param outputPath 集約ファイルの出力先
 * @param spreadsheetPath 表計算ソフト向けの集約ファイルの出力先
 */
export function saveAll(
  directory: string,
  extension: string,
  delimiter: Delimiter,
  outputPath: string,
  spreadsheetPath: string
) {
  const logger = Logger.configure('saveAll')

  // 既存の列位置を保つため、大項目と中項目は末尾に置く
  const columns: [number, string][] = [
    [1, '日付'],
    [2, '内容'],
    [3, '金額'],
    [4, '保有金融機関'],
    [7, 'メモ'],
    [5, '大項目'],
    [6, '中項目'],
  ]

  const files = fs.readdirSync(directory)
  const headers = columns.map(([, name]) => name).join(delimiter)

  const periods: PeriodRows[] = []
  for (const file of files) {
    const period = /^(\d{8}) - (\d{8})/.exec(file)
    if (!file.endsWith(extension)) {
      continue
    }
    if (!period) {
      logger.warn(`Skip ${file}: file name is not "YYYYMMDD - YYYYMMDD"`)
      continue
    }
    const [, start, end] = period

    const content = fs.readFileSync(`${directory}/${file}`, 'utf8')
    // 先頭行はヘッダ行のため除外する
    const rows = parseRows(content, delimiter, (reason) => {
      logger.warn(
        `Failed to parse ${file} strictly. Fall back to the legacy parser: ${reason}`
      )
    }).slice(1)
    const fileRows = rows
      .map((row) => columns.map(([index]) => row[index] ?? ''))
      .map((row) => {
        // 既存の期間ファイルには、日付の前後にリテラルの `\n` が残っているものがある
        const date = row[0]
          .replaceAll(String.raw`\n`, '')
          .trim()
          .split('(', 1)[0]
        const year = getYear(start, date)
        const [month, day] = date.split('/', 2)
        return [`${year}/${month}/${day}`, ...row.slice(1)]
      })
      .toReversed()

    periods.push({ start, end, rows: fileRows })
  }

  const allRows = dropOverlappedRows(periods)
  const loadedCount = periods.reduce((sum, p) => sum + p.rows.length, 0)
  logger.info(`Loaded rows: ${loadedCount}, kept rows: ${allRows.length}`)

  fs.writeFileSync(
    outputPath,
    `${headers}\n${serializeRows(allRows, delimiter)}`
  )
  fs.writeFileSync(
    spreadsheetPath,
    `${headers}\n${serializeSpreadsheetRows(allRows, delimiter, 2)}`
  )
}

/**
 * 収集済みの CSV を集約して `dataDir` 直下の `all.csv` へ保存する。
 *
 * @param dataDir 出力先のディレクトリ
 */
export function saveAllCsv(dataDir: string) {
  const logger = Logger.configure('saveAllCsv')
  logger.info('saveAllCsv()')
  saveAll(
    path.join(dataDir, 'csv'),
    '.csv',
    ',',
    path.join(dataDir, 'all.csv'),
    path.join(dataDir, 'spreadsheet', 'all.csv')
  )
}

/**
 * 収集済みの TSV を集約して `dataDir` 直下の `all.tsv` へ保存する。
 *
 * @param dataDir 出力先のディレクトリ
 */
export function saveAllTsv(dataDir: string) {
  const logger = Logger.configure('saveAllTsv')
  logger.info('saveAllTsv()')
  saveAll(
    path.join(dataDir, 'tsv'),
    '.tsv',
    '\t',
    path.join(dataDir, 'all.tsv'),
    path.join(dataDir, 'spreadsheet', 'all.tsv')
  )
}

/**
 * 出力先ディレクトリを、`dataDir` 自体を含めて存在しなければ作成する。
 *
 * @param dataDir 出力先のディレクトリ
 */
export function mkdirs(dataDir: string) {
  const directories = [
    'csv',
    'tsv',
    'screenshot',
    'html',
    path.join('spreadsheet', 'csv'),
    path.join('spreadsheet', 'tsv'),
  ]
  for (const directory of directories) {
    fs.mkdirSync(path.join(dataDir, directory), { recursive: true })
  }
}
