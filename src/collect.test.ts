/* eslint-disable @typescript-eslint/no-floating-promises -- node:test の describe/it は戻り値を待つ必要がない */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import {
  cf,
  CollectorElement,
  CollectorPage,
  Config,
  mkdirs,
  save,
  saveLoginFailure,
} from '#/collect'
import { createTempDir, createVirtualClock, mockLogger } from '#/test-utils'

/** フェイクのページが表現する 1 つの期間。 */
interface FakePeriod {
  heading: string
  /** 明細テーブルの行。テーブルがない画面は null */
  rows: string[][] | null
  html: string
}

/** 前の期間ボタンを押したときのフェイクの振る舞い。 */
interface FakeBehavior {
  /** 最古の期間で、ボタンを無効にするか有効のままにするか */
  atOldest: 'disabled' | 'enabled'
  /** 切り替え後、見出しが `Loading...` を返す回数 */
  delayReads?: number
  /** ボタンを押した後、見出しが戻らなくなる状態 */
  stuckAfterClick?: 'loading' | 'null'
  /** 期間の添字が `index` のとき、前の期間ボタンの最初の `count` 回の読み取りだけ無効を返す */
  disabledReads?: { index: number; count: number }
  /**
   * プレミアムモーダルの状態。省略時はモーダルの要素がない。
   * `open-at-oldest`: 最古の期間を表示している間、モーダルが開き、前の期間ボタンのクリックは覆われて失敗する。
   * `open-after-click`: 最古の期間で前の期間ボタンを押した後にモーダルが開く。
   * `closed-at-oldest`: 最古の期間で、`in` クラスのないモーダルの要素がある。
   */
  premiumModal?: 'open-at-oldest' | 'open-after-click' | 'closed-at-oldest'
}

/** フェイクのページが最初に表示する状態と、今月ボタンの振る舞い。 */
interface FakeStart {
  /** 最初に表示する期間の添字。既定は 0（最新の期間） */
  startIndex?: number
  /** 最初に見出しが `Loading...` を返す回数 */
  initialLoadingReads?: number
  /** 今月ボタンを押したとき、最新の期間へ戻るか、何も起きないか */
  today?: 'works' | 'noop'
}

/** 仮想時計の開始時刻。`RECENT` の期間内。 */
const NOW = new Date(2025, 11, 10).getTime()

const CONFIG: Config = {
  moneyforward: {
    base_url: 'https://moneyforward.example',
    mail_address: 'user@example.invalid',
    password: 'dummy-password',
  },
}

const HEADER_ROW = [
  '',
  '日付',
  '内容',
  '金額',
  '保有金融機関',
  '大項目',
  '中項目',
  'メモ',
]

/**
 * フェイクの要素を作る。
 *
 * @param properties ブラウザ側の関数へ渡す要素の中身
 * @param children `$$` が返す子要素
 * @param onClick クリックされたときの処理
 * @returns 要素
 */
function element(
  properties: Record<string, unknown>,
  children: CollectorElement[] = [],
  onClick: () => void = () => {
    throw new Error('click() is not expected on this element')
  }
): CollectorElement {
  return {
    $$: () => Promise.resolve(children),
    evaluate: (fn) => Promise.resolve(fn(properties)),
    click: () => {
      onClick()
      return Promise.resolve()
    },
  }
}

/**
 * 家計簿の画面を模したフェイクのページ。
 * 前の期間ボタンを押すと、`periods` の次の要素（より古い期間）へ移る。
 */
class FakePage implements CollectorPage {
  readonly gotoUrls: string[] = []
  readonly screenshotNames: string[] = []
  clickCount = 0
  todayClickCount = 0
  private index: number
  private loadingReads: number
  private stuck: 'none' | 'loading' | 'null' = 'none'
  private remainingDisabledReads: number
  private modalOpenedByClick = false

  constructor(
    private readonly periods: FakePeriod[],
    private readonly behavior: FakeBehavior,
    private readonly start: FakeStart = {}
  ) {
    this.index = start.startIndex ?? 0
    this.loadingReads = start.initialLoadingReads ?? 0
    this.remainingDisabledReads = behavior.disabledReads?.count ?? 0
  }

  private get period() {
    return this.periods[this.index]
  }

  private heading(): string | null {
    if (this.stuck === 'loading') {
      return 'Loading...'
    }
    if (this.stuck === 'null') {
      return null
    }
    if (this.loadingReads > 0) {
      this.loadingReads--
      return 'Loading...'
    }
    return this.period.heading
  }

  private isPreviousDisabled() {
    if (
      this.behavior.disabledReads?.index === this.index &&
      this.remainingDisabledReads > 0
    ) {
      this.remainingDisabledReads--
      return true
    }
    return (
      this.behavior.atOldest === 'disabled' &&
      this.index === this.periods.length - 1
    )
  }

  private isAtOldest() {
    return this.index === this.periods.length - 1
  }

  private clickPrevious() {
    this.clickCount++
    if (this.behavior.premiumModal === 'open-at-oldest' && this.isAtOldest()) {
      throw new Error('Node is covered by <div> at the click point')
    }
    if (
      this.behavior.premiumModal === 'open-after-click' &&
      this.isAtOldest()
    ) {
      this.modalOpenedByClick = true
    }
    if (this.behavior.stuckAfterClick) {
      this.stuck = this.behavior.stuckAfterClick
      return
    }
    if (this.index >= this.periods.length - 1) {
      return
    }
    this.index++
    this.loadingReads = this.behavior.delayReads ?? 0
  }

  private clickToday() {
    this.todayClickCount++
    if (this.start.today === 'noop') {
      return
    }
    this.index = 0
    this.loadingReads = this.behavior.delayReads ?? 0
  }

  private previousButton() {
    return element(
      { scrollIntoView: () => undefined },
      [],
      this.clickPrevious.bind(this)
    )
  }

  goto(url: string) {
    this.gotoUrls.push(url)
    return Promise.resolve()
  }

  $(selector: string) {
    if (selector === 'table#cf-detail-table') {
      const rows = this.period.rows
      if (rows === null) {
        return Promise.resolve(null)
      }
      const trs = rows.map((cells) =>
        element(
          {},
          cells.map((textContent) => element({ textContent }))
        )
      )
      return Promise.resolve(element({}, trs))
    }
    if (selector === 'button.fc-button-prev') {
      return Promise.resolve(this.previousButton())
    }
    if (selector === '#js-premium-modal') {
      return Promise.resolve(this.premiumModal())
    }
    throw new Error(`Unexpected selector: ${selector}`)
  }

  private premiumModal() {
    const { premiumModal } = this.behavior
    if (premiumModal === undefined) {
      return null
    }
    const isOpen =
      (premiumModal === 'open-at-oldest' && this.isAtOldest()) ||
      (premiumModal === 'open-after-click' && this.modalOpenedByClick)
    return element({
      classList: { contains: (token: string) => isOpen && token === 'in' },
    })
  }

  $eval<R>(selector: string, fn: (element: never) => R): Promise<R> {
    const run = fn as (properties: unknown) => R
    switch (selector) {
      case '.fc-header-title h2': {
        return Promise.resolve(run({ textContent: this.heading() }))
      }
      case 'html': {
        return Promise.resolve(run({ innerHTML: this.period.html }))
      }
      case 'button.fc-button-prev': {
        return Promise.resolve(
          run({
            disabled: this.isPreviousDisabled(),
            getAttribute: () => null,
            classList: { contains: () => false },
          })
        )
      }
      default: {
        throw new Error(`Unexpected selector: ${selector}`)
      }
    }
  }

  waitForSelector(selector: string) {
    if (selector === 'button.fc-button-prev') {
      return Promise.resolve(this.previousButton())
    }
    if (selector === 'button.fc-button-today') {
      return Promise.resolve(element({}, [], this.clickToday.bind(this)))
    }
    throw new Error(`Unexpected selector: ${selector}`)
  }

  screenshot(options: { path: `${string}.png` }) {
    this.screenshotNames.push(path.basename(options.path))
    fs.writeFileSync(options.path, 'png')
    return Promise.resolve()
  }
}

/**
 * 明細が 1 行だけの期間を作る。
 *
 * @param heading 見出し
 * @param content 内容（期間の判別に使う）
 * @returns 期間
 */
function period(heading: string, content: string): FakePeriod {
  return {
    heading,
    rows: [
      HEADER_ROW,
      ['', '12/10(木)', content, '-1,000', '銀行', '', '', ''],
    ],
    html: '<html></html>',
  }
}

const RECENT = period('2025/11/17 - 2025/12/14', '最新')
const MIDDLE = period('2025/10/20 - 2025/11/16', '中間')
const OLDEST = period('2024/12/10 - 2025/10/19', '最古')

const ALL_CSV_FILES = [
  '20241210 - 20251019.csv',
  '20251020 - 20251116.csv',
  '20251117 - 20251214.csv',
]

const ALL_SCREENSHOTS = [
  '20251117 - 20251214.png',
  '20251020 - 20251116.png',
  '20241210 - 20251019.png',
]

/**
 * ディレクトリ内のファイル名を、順序が環境に依存しないよう昇順で返す。
 *
 * @param directory ディレクトリ
 * @returns ファイル名
 */
function listFiles(directory: string) {
  return fs.readdirSync(directory).toSorted((a, b) => a.localeCompare(b))
}

describe('mkdirs', () => {
  it('出力先と、その配下の保存先ディレクトリを作る', (t) => {
    const dataDir = path.join(createTempDir(t), 'nested', 'data')
    mkdirs(dataDir)
    for (const directory of [
      'csv',
      'tsv',
      'screenshot',
      'html',
      path.join('spreadsheet', 'csv'),
      path.join('spreadsheet', 'tsv'),
    ]) {
      assert.ok(
        fs.statSync(path.join(dataDir, directory)).isDirectory(),
        directory
      )
    }
  })
})

describe('save', () => {
  it('表示期間のファイル名で、6 種類の出力を保存する', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage(
      [
        {
          heading: '2025/11/17 - 2025/12/14',
          rows: [
            HEADER_ROW,
            [
              '',
              '12/10(木)',
              '=SUM(A1)',
              '-1,234',
              '銀行A',
              '食費',
              '外食',
              '行1\n行2',
            ],
          ],
          html: '<html></html>',
        },
      ],
      { atOldest: 'disabled' }
    )

    await save(CONFIG, page, { dataDir })

    const name = '20251117 - 20251214'
    const header =
      '"","日付","内容","金額","保有金融機関","大項目","中項目","メモ"'
    const row = (content: string, delimiter: string) =>
      [
        '""',
        '"12/10(木)"',
        content,
        '"-1,234"',
        '"銀行A"',
        '"食費"',
        '"外食"',
        String.raw`"行1\n行2"`,
      ].join(delimiter)
    const read = (...segments: string[]) =>
      fs.readFileSync(path.join(dataDir, ...segments), 'utf8')

    assert.equal(
      read('csv', `${name}.csv`),
      `${header}\n${row('"=SUM(A1)"', ',')}\n`
    )
    assert.equal(
      read('tsv', `${name}.tsv`),
      `${header.replaceAll(',', '\t')}\n${row('"=SUM(A1)"', '\t')}\n`
    )
    assert.equal(
      read('spreadsheet', 'csv', `${name}.csv`),
      `${header}\n${row(`"'=SUM(A1)"`, ',')}\n`
    )
    assert.equal(
      read('spreadsheet', 'tsv', `${name}.tsv`),
      `${header.replaceAll(',', '\t')}\n${row(`"'=SUM(A1)"`, '\t')}\n`
    )
    assert.deepEqual(page.screenshotNames, [`${name}.png`])
    assert.ok(fs.existsSync(path.join(dataDir, 'screenshot', `${name}.png`)))
    assert.ok(fs.existsSync(path.join(dataDir, 'html', `${name}.html`)))
  })

  it('セルの前後の改行は取り除き、内部の改行は \\n へ置換して保存する', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage(
      [
        {
          heading: '2025/11/17 - 2025/12/14',
          rows: [
            HEADER_ROW,
            [
              '',
              '\n\n12/10(水)\n\n',
              '内容',
              '-100',
              '銀行A',
              '食費',
              '外食',
              '\n行1\n行2\n',
            ],
          ],
          html: '<html></html>',
        },
      ],
      { atOldest: 'disabled' }
    )

    await save(CONFIG, page, { dataDir })

    assert.equal(
      fs.readFileSync(
        path.join(dataDir, 'csv', '20251117 - 20251214.csv'),
        'utf8'
      ),
      [
        '"","日付","内容","金額","保有金融機関","大項目","中項目","メモ"',
        [
          '""',
          '"12/10(水)"',
          '"内容"',
          '"-100"',
          '"銀行A"',
          '"食費"',
          '"外食"',
          String.raw`"行1\n行2"`,
        ].join(','),
        '',
      ].join('\n')
    )
  })

  it('保存する HTML の href と src を絶対 URL にする', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage(
      [
        {
          ...RECENT,
          html: '<html><a href="/cf">家計簿</a><img src="//cdn.example/a.png"><a href="#top"></a></html>',
        },
      ],
      { atOldest: 'disabled' }
    )

    await save(CONFIG, page, { dataDir })

    assert.equal(
      fs.readFileSync(
        path.join(dataDir, 'html', '20251117 - 20251214.html'),
        'utf8'
      ),
      '<html><a href="https://moneyforward.example/cf">家計簿</a><img src="https://cdn.example/a.png"><a href="#top"></a></html>'
    )
  })

  it('明細テーブルがなければ CSV と TSV を書かず、スクリーンショットと HTML は書く', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([{ ...RECENT, rows: null }], {
      atOldest: 'disabled',
    })

    await save(CONFIG, page, { dataDir })

    for (const directory of [
      'csv',
      'tsv',
      path.join('spreadsheet', 'csv'),
      path.join('spreadsheet', 'tsv'),
    ]) {
      assert.deepEqual(fs.readdirSync(path.join(dataDir, directory)), [])
    }
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'screenshot')), [
      '20251117 - 20251214.png',
    ])
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'html')), [
      '20251117 - 20251214.html',
    ])
  })

  it('見出しが空なら何も保存しない', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([{ ...RECENT, heading: '' }], {
      atOldest: 'disabled',
    })

    await save(CONFIG, page, { dataDir })

    assert.deepEqual(page.screenshotNames, [])
    for (const directory of ['csv', 'tsv', 'screenshot', 'html']) {
      assert.deepEqual(fs.readdirSync(path.join(dataDir, directory)), [])
    }
  })

  it('base_url が未設定なら、HTML を保存せずに例外を投げる', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT], { atOldest: 'disabled' })

    await assert.rejects(
      save({ moneyforward: { mail_address: 'a', password: 'b' } }, page, {
        dataDir,
      }),
      { message: 'moneyforward.base_url is not set' }
    )
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'html')), [])
  })
})

describe('cf', () => {
  /**
   * 3 期間のフェイクのページで `cf` を実行する。
   *
   * @param t テストコンテキスト
   * @param behavior 前の期間ボタンの振る舞い
   * @returns ページと出力先
   */
  async function collectAll(
    t: Parameters<typeof createTempDir>[0],
    behavior: FakeBehavior
  ) {
    const logs = mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT, MIDDLE, OLDEST], behavior)
    await cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) })
    return {
      page,
      dataDir,
      logs: logs.map((log) => log.message),
      csvFiles: listFiles(path.join(dataDir, 'csv')),
    }
  }

  it('最古の期間までさかのぼり、各期間を 1 回ずつ保存する', async (t) => {
    const { page, dataDir, csvFiles } = await collectAll(t, {
      atOldest: 'disabled',
    })

    assert.deepEqual(page.gotoUrls, ['https://moneyforward.example/cf'])
    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
    assert.deepEqual(csvFiles, ALL_CSV_FILES)
    const contentOf = (file: string) =>
      fs.readFileSync(path.join(dataDir, 'csv', file), 'utf8')
    assert.ok(contentOf(ALL_CSV_FILES[0]).includes('"最古"'))
    assert.ok(contentOf(ALL_CSV_FILES[1]).includes('"中間"'))
    assert.ok(contentOf(ALL_CSV_FILES[2]).includes('"最新"'))
  })

  it('最古の期間から始まっていたら、今月ボタンを 1 回押して最新の期間から保存する', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage(
      [RECENT, MIDDLE, OLDEST],
      { atOldest: 'disabled' },
      { startIndex: 2 }
    )

    await cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) })

    assert.equal(page.todayClickCount, 1)
    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
    assert.deepEqual(listFiles(path.join(dataDir, 'csv')), ALL_CSV_FILES)
  })

  it('最新の期間が表示済みなら、今月ボタンを押さない', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT, MIDDLE, OLDEST], {
      atOldest: 'disabled',
    })

    await cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) })

    assert.equal(page.todayClickCount, 0)
    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
  })

  it('開始時に見出しが Loading... なら、今月ボタンを 1 回押し、最新の期間になるのを待って保存する', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage(
      [RECENT, MIDDLE, OLDEST],
      { atOldest: 'disabled', delayReads: 2 },
      { startIndex: 2, initialLoadingReads: 1 }
    )

    await cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) })

    assert.equal(page.todayClickCount, 1)
    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
  })

  it('今月ボタンを押しても最新の期間にならなければ、何も保存せずに例外を投げる', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage(
      [RECENT, MIDDLE, OLDEST],
      { atOldest: 'disabled' },
      { startIndex: 2, today: 'noop' }
    )

    await assert.rejects(
      cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) }),
      {
        message: `Latest period was not displayed within 30000 ms (heading: "2024/12/10 - 2025/10/19", now: ${new Date(NOW + 3000 + 30_000).toISOString()})`,
      }
    )
    assert.equal(page.todayClickCount, 1)
    assert.deepEqual(page.screenshotNames, [])
    assert.deepEqual(listFiles(path.join(dataDir, 'csv')), [])
  })

  it('期間の切り替え中の Loading... を待ってから、次の期間を保存する', async (t) => {
    const { page, csvFiles } = await collectAll(t, {
      atOldest: 'disabled',
      delayReads: 3,
    })

    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
    assert.deepEqual(csvFiles, ALL_CSV_FILES)
  })

  it('最古の期間でボタンが有効のまま見出しが変わらなければ、正常に終了する', async (t) => {
    const { page, csvFiles } = await collectAll(t, { atOldest: 'enabled' })

    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
    assert.deepEqual(csvFiles, ALL_CSV_FILES)
  })

  it('最古の期間でプレミアムモーダルが開いていたら、前の期間ボタンを押さずに正常に終了する', async (t) => {
    const { page, logs, csvFiles } = await collectAll(t, {
      atOldest: 'enabled',
      premiumModal: 'open-at-oldest',
    })

    assert.equal(page.clickCount, 2)
    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
    assert.deepEqual(csvFiles, ALL_CSV_FILES)
    assert.ok(logs.includes('Premium modal is open. Reached the oldest.'))
  })

  it('前の期間ボタンを押した後にプレミアムモーダルが開いたら、正常に終了する', async (t) => {
    const { page, logs, csvFiles } = await collectAll(t, {
      atOldest: 'enabled',
      premiumModal: 'open-after-click',
    })

    assert.equal(page.clickCount, 3)
    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
    assert.deepEqual(csvFiles, ALL_CSV_FILES)
    assert.ok(logs.includes('Premium modal is open. Reached the oldest.'))
  })

  it('プレミアムモーダルが閉じていたら、従来どおり見出しが変わらないことで最古の期間と判断する', async (t) => {
    const { logs } = await collectAll(t, {
      atOldest: 'enabled',
      premiumModal: 'closed-at-oldest',
    })

    assert.ok(
      logs.includes(
        'Heading did not change within 30000 ms: 2024/12/10 - 2025/10/19. Reached the oldest.'
      )
    )
    assert.ok(logs.every((log) => !log.includes('Premium modal')))
  })

  it('最古の期間で前の期間ボタンが無効なら、押さずに終了する', async (t) => {
    const { page } = await collectAll(t, { atOldest: 'disabled' })

    assert.equal(page.clickCount, 2)
  })

  it('前の期間ボタンが一時的に無効でも、最古の期間と判定せず遡りを続ける', async (t) => {
    const records = mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT, MIDDLE, OLDEST], {
      atOldest: 'disabled',
      disabledReads: { index: 1, count: 3 },
    })

    await cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) })

    assert.deepEqual(page.screenshotNames, ALL_SCREENSHOTS)
    assert.deepEqual(
      records.filter((record) => record.level === 'warn'),
      [
        {
          level: 'warn',
          message:
            'Previous period button was disabled temporarily and became enabled again (heading: "2025/10/20 - 2025/11/16")',
        },
      ]
    )
  })

  it('前の期間ボタンが無効のまま続いても、見出しが最古の期間でなければ、例外を投げる', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT, MIDDLE], { atOldest: 'disabled' })

    await assert.rejects(
      cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) }),
      {
        message: `Previous period button looked oldest but the heading is not the oldest period (heading: "2025/10/20 - 2025/11/16", now: ${new Date(NOW + 52_000).toISOString()})`,
      }
    )
  })

  it('ボタンが有効のまま見出しが変わらなくても、見出しが最古の期間でなければ、例外を投げる', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT, MIDDLE], { atOldest: 'enabled' })

    await assert.rejects(
      cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) }),
      {
        message: `Previous period button looked oldest but the heading is not the oldest period (heading: "2025/10/20 - 2025/11/16", now: ${new Date(NOW + 52_000).toISOString()})`,
      }
    )
  })

  it('ボタンが有効な期間では確認のために待たず、最古の期間でだけ 30 秒待つ', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT, MIDDLE, OLDEST], {
      atOldest: 'disabled',
    })
    const clock = createVirtualClock(NOW)

    await cf(CONFIG, page, { dataDir, clock })

    // 開始時 3000 + 保存後 7000 × 3 + 切り替え後 5000 × 2 + 最古での確認 30000
    assert.equal(clock.now() - NOW, 64_000)
  })

  it('見出しが Loading... のまま切り替わらなければ、収集失敗として例外を投げる', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT, MIDDLE], {
      atOldest: 'disabled',
      stuckAfterClick: 'loading',
    })

    await assert.rejects(
      cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) }),
      {
        message:
          'Heading did not change to a new period within 30000 ms (before: "2025/11/17 - 2025/12/14", current: "Loading...", result: loading)',
      }
    )
    assert.deepEqual(page.screenshotNames, ['20251117 - 20251214.png'])
  })

  it('見出しを取得できないまま切り替わらなければ、収集失敗として例外を投げる', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([RECENT, MIDDLE], {
      atOldest: 'disabled',
      stuckAfterClick: 'null',
    })

    await assert.rejects(
      cf(CONFIG, page, { dataDir, clock: createVirtualClock(NOW) }),
      {
        message:
          'Heading did not change to a new period within 30000 ms (before: "2025/11/17 - 2025/12/14", current: "null", result: unknown)',
      }
    )
  })
})

/**
 * ローカル時刻から、ログイン失敗時の保存名を組み立てる。`TZ` に依存しないよう、テストでも getter で作る。
 *
 * @param date 日時
 * @returns `login-failed-YYYYMMDD-HHmmss`
 */
function loginFailedName(date: Date) {
  const two = (value: number) => value.toString().padStart(2, '0')
  return `login-failed-${date.getFullYear()}${two(date.getMonth() + 1)}${two(
    date.getDate()
  )}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`
}

describe('saveLoginFailure', () => {
  const LOGIN_PAGE: FakePeriod = {
    heading: '',
    rows: null,
    html: '<html><a href="/x">x</a></html>',
  }

  it('実行日時の名前で、スクリーンショットと絶対 URL 化した HTML を保存する', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const at = new Date(2026, 11, 13, 1, 30, 45)
    const name = loginFailedName(at)

    await saveLoginFailure(
      CONFIG,
      new FakePage([LOGIN_PAGE], { atOldest: 'disabled' }),
      { dataDir, clock: createVirtualClock(at.getTime()) }
    )

    assert.deepEqual(listFiles(path.join(dataDir, 'screenshot')), [
      `${name}.png`,
    ])
    assert.equal(
      fs.readFileSync(path.join(dataDir, 'html', `${name}.html`), 'utf8'),
      '<html><a href="https://moneyforward.example/x">x</a></html>'
    )
  })

  it('時刻が違う呼び出しは、前回の保存を上書きしない', async (t) => {
    mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const first = new Date(2026, 11, 13, 1, 30, 45)
    const second = new Date(2026, 11, 13, 2, 30, 45)

    for (const at of [first, second]) {
      await saveLoginFailure(
        CONFIG,
        new FakePage([LOGIN_PAGE], { atOldest: 'disabled' }),
        { dataDir, clock: createVirtualClock(at.getTime()) }
      )
    }

    assert.deepEqual(
      listFiles(path.join(dataDir, 'html')),
      [first, second].map((at) => `${loginFailedName(at)}.html`)
    )
  })

  it('保存に失敗しても例外を投げず、ページの内容を含まない警告を出す', async (t) => {
    const logs = mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const page = new FakePage([LOGIN_PAGE], { atOldest: 'disabled' })
    page.screenshot = () => Promise.reject(new Error('browser closed'))

    await saveLoginFailure(CONFIG, page, { dataDir })

    assert.deepEqual(
      logs.filter((log) => log.level === 'warn'),
      [
        {
          level: 'warn',
          message: 'Failed to save login failure page: browser closed',
        },
      ]
    )
    assert.deepEqual(listFiles(path.join(dataDir, 'html')), [])
  })

  it('base_url が未設定でも例外を投げず、警告を出す', async (t) => {
    const logs = mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    const config: Config = {
      moneyforward: { mail_address: 'user@example.invalid', password: 'x' },
    }

    await saveLoginFailure(
      config,
      new FakePage([LOGIN_PAGE], { atOldest: 'disabled' }),
      { dataDir }
    )

    assert.deepEqual(
      logs.filter((log) => log.level === 'warn'),
      [
        {
          level: 'warn',
          message:
            'Failed to save login failure page: moneyforward.base_url is not set',
        },
      ]
    )
  })
})
