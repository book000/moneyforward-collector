/* eslint-disable @typescript-eslint/no-floating-promises -- node:test の describe/it は戻り値を待つ必要がない */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  Delimiter,
  parseRows,
  parseRowsLegacy,
  parseRowsStrict,
  serializeRows,
  serializeSpreadsheetRows,
} from '#/csv.js'

const delimiters: Delimiter[] = [',', '\t']

describe('serializeRows / parseRowsStrict', () => {
  for (const delimiter of delimiters) {
    const name = delimiter === ',' ? 'CSV' : 'TSV'

    it(`${name}: ダブルクォートを含む値が往復で同一になる`, () => {
      const rows = [['A"B', '"', '""', '"始まり', '終わり"', '日付']]
      const text = serializeRows(rows, delimiter)
      assert.deepEqual(parseRowsStrict(text, delimiter), rows)
    })

    it(`${name}: ダブルクォートが二重化される`, () => {
      assert.equal(
        serializeRows([['A"B', 'C']], delimiter),
        `"A""B"${delimiter}"C"\n`
      )
    })

    it(`${name}: 空欄もダブルクォートで囲まれる`, () => {
      assert.equal(
        serializeRows([['a', '', 'c']], delimiter),
        `"a"${delimiter}""${delimiter}"c"\n`
      )
    })

    it(`${name}: タブ、カンマ、改行、空欄を含む値が壊れない`, () => {
      const rows = [
        ['a,b', 'c\td', 'e\nf', 'g\r\nh', '', ' '],
        ['', '', '', '', '', ''],
        ['1', '2', '3', '4', '5', '6'],
      ]
      const text = serializeRows(rows, delimiter)
      assert.deepEqual(parseRowsStrict(text, delimiter), rows)
    })

    it(`${name}: 行ごとに列数が異なっていてもパースできる`, () => {
      const rows = [['a', 'b', 'c'], ['d']]
      const text = serializeRows(rows, delimiter)
      assert.deepEqual(parseRowsStrict(text, delimiter), rows)
    })

    it(`${name}: 行が空の場合は空文字列になる`, () => {
      assert.equal(serializeRows([], delimiter), '')
    })
  }
})

describe('parseRows', () => {
  it('ダブルクォートが未エスケープの旧形式ファイルは旧パーサへフォールバックする', () => {
    const legacy = '"日付","内容"\n"2021/01/01","A"B"\n'
    assert.throws(() => parseRowsStrict(legacy, ','), {
      code: 'CSV_INVALID_CLOSING_QUOTE',
    })

    let fallbackCalled = false
    const rows = parseRows(legacy, ',', () => {
      fallbackCalled = true
    })
    assert.ok(fallbackCalled)
    assert.deepEqual(rows, [
      ['日付', '内容'],
      ['2021/01/01', 'A"B'],
    ])
  })

  it('フォールバック時の理由にセル値を含めず、エラーコードと行番号だけを渡す', () => {
    const content = '"日付","内容"\n"2021/01/01","SYNTHETIC_PRIVATE"oops"\n'
    const reasons: string[] = []
    parseRows(content, ',', (reason) => {
      reasons.push(reason)
    })
    assert.deepEqual(reasons, ['code=CSV_INVALID_CLOSING_QUOTE line=2'])
  })

  it('正しい形式のファイルではフォールバックしない', () => {
    const text = serializeRows([['A"B', 'C']], ',')
    let fallbackCalled = false
    const rows = parseRows(text, ',', () => {
      fallbackCalled = true
    })
    assert.equal(fallbackCalled, false)
    assert.deepEqual(rows, [['A"B', 'C']])
  })
})

describe('parseRowsLegacy', () => {
  it('空行を無視し、前後のダブルクォートを取り除く', () => {
    assert.deepEqual(parseRowsLegacy('"a"\t"b"\n\n"c"\t""\n', '\t'), [
      ['a', 'b'],
      ['c', ''],
    ])
  })

  it('セル内の " は、前後の引用符だけを取り除いて変換しない', () => {
    assert.deepEqual(parseRowsLegacy('"A""B","C"D"\n', ','), [['A""B', 'C"D']])
  })
})

describe('serializeSpreadsheetRows', () => {
  for (const delimiter of delimiters) {
    it(`${delimiter === ',' ? 'CSV' : 'TSV'}: 文字列の数式をエスケープし、金額と元データを保持する`, () => {
      const rows = [
        [
          '=1+1',
          '+cmd',
          '-text',
          '-1,234',
          '@x',
          '\tcmd',
          '\rcmd',
          '普通',
          "'=1",
        ],
        ['=2', 'text', '', '=1+1'],
        ['x', 'y', 'z', '-123'],
      ]
      const original = structuredClone(rows)
      const safe = parseRowsStrict(
        serializeSpreadsheetRows(rows, delimiter, 3),
        delimiter
      )
      assert.deepEqual(safe, [
        [
          "'=1+1",
          "'+cmd",
          "'-text",
          '-1,234',
          "'@x",
          "'\tcmd",
          "'\rcmd",
          '普通',
          "'=1",
        ],
        ["'=2", 'text', '', "'=1+1"],
        ['x', 'y', 'z', '-123'],
      ])
      assert.deepEqual(rows, original)
    })

    it(`${delimiter === ',' ? 'CSV' : 'TSV'}: 金額列は桁区切りと小数を含む数値だけをそのまま保つ`, () => {
      const safe = parseRowsStrict(
        serializeSpreadsheetRows(
          [['+1,234.50'], ['1234'], ['-1,23'], ['-abc'], ['abc']].map(
            (cell) => ['x', 'y', 'z', ...cell]
          ),
          delimiter,
          3
        ),
        delimiter
      )
      assert.deepEqual(
        safe.map((row) => row[3]),
        ['+1,234.50', '1234', "'-1,23", "'-abc", 'abc']
      )
    })
  }
})
