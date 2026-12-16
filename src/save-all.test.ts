/* eslint-disable @typescript-eslint/no-floating-promises -- node:test の describe/it は戻り値を待つ必要がない */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { getYear, mkdirs, saveAllCsv, saveAllTsv } from '#/collect'
import { Delimiter, serializeRows } from '#/csv'
import { createTempDir, mockLogger } from '#/test-utils'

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
 * 収集済みファイルの明細行を作る。
 *
 * @param date 月日（MM/DD(曜日)）
 * @param content 内容
 * @param amount 金額
 * @returns 行データ。列の位置は MoneyForward の画面に合わせる
 */
function dataRow(date: string, content: string, amount = '-100'): string[] {
  return ['', date, content, amount, '銀行', '大', '中', `メモ${content}`]
}

/**
 * 集約ファイルの 1 行をシリアライズ済みの形で作る。
 *
 * @param cells 日付、内容、金額、保有金融機関、メモ、大項目、中項目
 * @param delimiter 区切り文字
 * @returns 末尾に LF を含む 1 行
 */
function allRow(cells: string[], delimiter: Delimiter) {
  return serializeRows([cells], delimiter)
}

const HEADERS = [
  '日付',
  '内容',
  '金額',
  '保有金融機関',
  'メモ',
  '大項目',
  '中項目',
]

/**
 * 期間ファイルを収集済みファイルのディレクトリへ書く。
 *
 * @param directory ディレクトリ
 * @param name 拡張子を除いたファイル名
 * @param extension 拡張子（ドット付き）
 * @param rows ヘッダ行を除いた明細行（画面と同じく新しい順）
 * @param delimiter 区切り文字
 */
function writePeriod(
  directory: string,
  name: string,
  extension: string,
  rows: string[][],
  delimiter: Delimiter
) {
  fs.writeFileSync(
    path.join(directory, `${name}${extension}`),
    serializeRows([HEADER_ROW, ...rows], delimiter)
  )
}

const formats = [
  {
    label: 'CSV',
    delimiter: ',' as const,
    extension: '.csv',
    directory: 'csv',
    saveAll: saveAllCsv,
  },
  {
    label: 'TSV',
    delimiter: '\t' as const,
    extension: '.tsv',
    directory: 'tsv',
    saveAll: saveAllTsv,
  },
]

describe('getYear', () => {
  it('12 月始まりの期間の 1 月は、翌年とみなす', () => {
    assert.equal(getYear('20201210', '01/01(金)'), '2021')
  })

  it('12 月始まりの期間の 12 月は、ファイル名の年のまま', () => {
    assert.equal(getYear('20201210', '12/31(木)'), '2020')
  })

  it('12 月始まり以外の期間の 1 月は、ファイル名の年のまま', () => {
    assert.equal(getYear('20210210', '01/01(金)'), '2021')
    assert.equal(getYear('20201117', '01/01(金)'), '2020')
  })
})

for (const format of formats) {
  describe(`${format.label} の集約 (saveAll${format.label})`, () => {
    /**
     * 出力先を作り、期間ファイルを書く。
     *
     * @param t テストコンテキスト
     * @param files 期間ファイル（名前と明細行）
     * @returns 出力先
     */
    function setup(
      t: Parameters<typeof createTempDir>[0],
      files: Record<string, string[][]>
    ) {
      const dataDir = createTempDir(t)
      mkdirs(dataDir)
      for (const [name, rows] of Object.entries(files)) {
        writePeriod(
          path.join(dataDir, format.directory),
          name,
          format.extension,
          rows,
          format.delimiter
        )
      }
      return dataDir
    }

    const read = (dataDir: string, ...segments: string[]) =>
      fs.readFileSync(path.join(dataDir, ...segments), 'utf8')
    const header = HEADERS.join(format.delimiter)

    it('12 月始まりの期間の 1 月を翌年として、古い日付から順に集約する', (t) => {
      mockLogger(t)
      const dataDir = setup(t, {
        '20201210 - 20210106': [
          dataRow('01/05(火)', 'B'),
          dataRow('12/31(木)', 'A'),
        ],
      })

      format.saveAll(dataDir)

      assert.equal(
        read(dataDir, `all${format.extension}`),
        header +
          '\n' +
          allRow(
            ['2020/12/31', 'A', '-100', '銀行', 'メモA', '大', '中'],
            format.delimiter
          ) +
          allRow(
            ['2021/01/05', 'B', '-100', '銀行', 'メモB', '大', '中'],
            format.delimiter
          )
      )
    })

    it('リテラルの \\n 入りの日付でも、年をまたぐ期間ファイルが当年の行を落とさない', (t) => {
      mockLogger(t)
      const lit = (monthDay: string) => String.raw`\n\n${monthDay}\n\n`
      const dataDir = setup(t, {
        '20261117 - 20261214': [
          dataRow(lit('12/14(月)'), 'C'),
          dataRow(lit('12/01(火)'), 'B'),
        ],
        '20261215 - 20270114': [],
      })

      format.saveAll(dataDir)

      const expected =
        header +
        '\n' +
        allRow(
          ['2026/12/01', 'B', '-100', '銀行', 'メモB', '大', '中'],
          format.delimiter
        ) +
        allRow(
          ['2026/12/14', 'C', '-100', '銀行', 'メモC', '大', '中'],
          format.delimiter
        )
      assert.equal(read(dataDir, `all${format.extension}`), expected)
      assert.ok(
        !read(dataDir, 'spreadsheet', `all${format.extension}`).includes(
          String.raw`\n`
        )
      )
    })

    it('リテラルの \\n 入りの 12 月始まりの期間でも、1 月を翌年にする', (t) => {
      mockLogger(t)
      const dataDir = setup(t, {
        '20261210 - 20270109': [
          dataRow(String.raw`\n\n01/05(火)\n\n`, 'B'),
          dataRow(String.raw`\n\n12/31(木)\n\n`, 'A'),
        ],
      })

      format.saveAll(dataDir)

      assert.equal(
        read(dataDir, `all${format.extension}`),
        header +
          '\n' +
          allRow(
            ['2026/12/31', 'A', '-100', '銀行', 'メモA', '大', '中'],
            format.delimiter
          ) +
          allRow(
            ['2027/01/05', 'B', '-100', '銀行', 'メモB', '大', '中'],
            format.delimiter
          )
      )
    })

    it('期間が重なる日付は、新しい期間の行だけを残す', (t) => {
      const records = mockLogger(t)
      const dataDir = setup(t, {
        '20240101 - 20240129': [
          dataRow('01/20(土)', '旧'),
          dataRow('01/10(水)', '旧のみ'),
        ],
        '20240115 - 20240212': [dataRow('01/20(土)', '新')],
      })

      format.saveAll(dataDir)

      assert.equal(
        read(dataDir, `all${format.extension}`),
        header +
          '\n' +
          allRow(
            ['2024/01/10', '旧のみ', '-100', '銀行', 'メモ旧のみ', '大', '中'],
            format.delimiter
          ) +
          allRow(
            ['2024/01/20', '新', '-100', '銀行', 'メモ新', '大', '中'],
            format.delimiter
          )
      )
      assert.ok(
        records.some(
          (record) =>
            record.level === 'info' &&
            record.message === 'Loaded rows: 3, kept rows: 2'
        )
      )
    })

    it('表計算ソフト向けのファイルだけ、数式をエスケープして金額の数値を保つ', (t) => {
      mockLogger(t)
      const dataDir = setup(t, {
        '20240101 - 20240129': [dataRow('01/10(水)', '=SUM(A1)', '-1,234')],
      })

      format.saveAll(dataDir)

      const row = (content: string) =>
        allRow(
          ['2024/01/10', content, '-1,234', '銀行', 'メモ=SUM(A1)', '大', '中'],
          format.delimiter
        )
      assert.equal(
        read(dataDir, `all${format.extension}`),
        `${header}\n${row('=SUM(A1)')}`
      )
      assert.equal(
        read(dataDir, 'spreadsheet', `all${format.extension}`),
        `${header}\n${row(`'=SUM(A1)`)}`
      )
    })

    it('期間のファイル名でないファイルは警告してスキップし、拡張子が違うファイルは無視する', (t) => {
      const records = mockLogger(t)
      const dataDir = setup(t, {
        '20240101 - 20240129': [dataRow('01/10(水)', 'A')],
        memo: [dataRow('01/11(木)', 'スキップされる')],
      })
      const directory = path.join(dataDir, format.directory)
      fs.writeFileSync(path.join(directory, 'note.txt'), 'ignored')

      format.saveAll(dataDir)

      assert.deepEqual(
        records
          .filter((record) => record.level === 'warn')
          .map((record) => record.message),
        [`Skip memo${format.extension}: file name is not "YYYYMMDD - YYYYMMDD"`]
      )
      assert.equal(
        read(dataDir, `all${format.extension}`),
        header +
          '\n' +
          allRow(
            ['2024/01/10', 'A', '-100', '銀行', 'メモA', '大', '中'],
            format.delimiter
          )
      )
    })
  })
}

describe('旧形式のファイルの集約', () => {
  it('旧パーサへフォールバックして集約し、ログにセルの値を含めない', (t) => {
    const records = mockLogger(t)
    const dataDir = createTempDir(t)
    mkdirs(dataDir)
    fs.writeFileSync(
      path.join(dataDir, 'csv', '20210101 - 20210131.csv'),
      [
        '"","日付","内容","金額","保有金融機関","大項目","中項目","メモ"',
        '"","01/05(火)","SYNTHETIC_PRIVATE"oops","-100","銀行","大","中","メモ"',
        '',
      ].join('\n')
    )

    saveAllCsv(dataDir)

    assert.equal(
      fs.readFileSync(path.join(dataDir, 'all.csv'), 'utf8'),
      `${HEADERS.join(',')}\n"2021/01/05","SYNTHETIC_PRIVATE""oops","-100","銀行","メモ","大","中"\n`
    )
    assert.deepEqual(
      records
        .filter((record) => record.level === 'warn')
        .map((record) => record.message),
      [
        'Failed to parse 20210101 - 20210131.csv strictly. Fall back to the legacy parser: code=CSV_INVALID_CLOSING_QUOTE line=2',
      ]
    )
    assert.deepEqual(
      records.filter((record) => record.message.includes('SYNTHETIC_PRIVATE')),
      []
    )
  })
})
