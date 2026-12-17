/* eslint-disable @typescript-eslint/no-floating-promises -- node:test の describe/it は戻り値を待つ必要がない */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  isOldestPeriod,
  isPeriodChanged,
  isPeriodContaining,
  judgeAfterTimeout,
} from '#/period'

const BEFORE = '2025/11/17 - 2025/12/14'
const NEXT = '2025/10/20 - 2025/11/16'

describe('isPeriodChanged', () => {
  it('別の期間の見出しなら真', () => {
    assert.equal(isPeriodChanged(BEFORE, NEXT), true)
  })

  it('直前と同じ見出しなら偽', () => {
    assert.equal(isPeriodChanged(BEFORE, BEFORE), false)
  })

  it('前後の空白だけが違う同じ見出しなら偽', () => {
    assert.equal(isPeriodChanged(BEFORE, ` ${BEFORE} `), false)
  })

  it('Loading... なら偽', () => {
    assert.equal(isPeriodChanged(BEFORE, 'Loading...'), false)
  })

  it('前後に空白を含む Loading... なら偽', () => {
    assert.equal(isPeriodChanged(BEFORE, ' Loading... '), false)
  })

  it('現在の見出しが null なら偽', () => {
    assert.equal(isPeriodChanged(BEFORE, null), false)
  })

  it('直前の見出しが null でも、現在が別の期間なら真', () => {
    assert.equal(isPeriodChanged(null, NEXT), true)
  })
})

describe('judgeAfterTimeout', () => {
  it('最古期間: ボタンが有効でも見出しが変わらなければ oldest', () => {
    assert.equal(judgeAfterTimeout(BEFORE, BEFORE), 'oldest')
  })

  it('Loading... のままなら遅い切り替えとして loading', () => {
    assert.equal(judgeAfterTimeout(BEFORE, 'Loading...'), 'loading')
  })

  it('前後に空白を含む Loading... でも loading', () => {
    assert.equal(judgeAfterTimeout(BEFORE, ' Loading... '), 'loading')
  })

  it('別の期間へ切り替わっていれば changed', () => {
    assert.equal(judgeAfterTimeout(BEFORE, NEXT), 'changed')
  })

  it('現在の見出しが null なら unknown', () => {
    assert.equal(judgeAfterTimeout(BEFORE, null), 'unknown')
  })

  it('直前の見出しが null なら unknown', () => {
    assert.equal(judgeAfterTimeout(null, BEFORE), 'unknown')
  })
})

describe('isPeriodContaining', () => {
  it('開始日の 0 時を含む', () => {
    assert.equal(
      isPeriodContaining(BEFORE, new Date(2025, 10, 17).getTime()),
      true
    )
  })

  it('終了日の 23:59 を含む', () => {
    assert.equal(
      isPeriodContaining(BEFORE, new Date(2025, 11, 14, 23, 59).getTime()),
      true
    )
  })

  it('開始日の前日の 23:59 は含まない', () => {
    assert.equal(
      isPeriodContaining(BEFORE, new Date(2025, 10, 16, 23, 59).getTime()),
      false
    )
  })

  it('終了日の翌日の 0 時は含まない', () => {
    assert.equal(
      isPeriodContaining(BEFORE, new Date(2025, 11, 15).getTime()),
      false
    )
  })

  it('見出しが null なら偽', () => {
    assert.equal(
      isPeriodContaining(null, new Date(2025, 11, 10).getTime()),
      false
    )
  })

  it('Loading... なら偽', () => {
    assert.equal(
      isPeriodContaining('Loading...', new Date(2025, 11, 10).getTime()),
      false
    )
  })

  it('日付として読めない見出しなら偽', () => {
    assert.equal(
      isPeriodContaining('abc - def', new Date(2025, 11, 10).getTime()),
      false
    )
  })

  it('期間の区切りが 1 つでない見出しなら偽', () => {
    assert.equal(
      isPeriodContaining('2025/11/17', new Date(2025, 11, 10).getTime()),
      false
    )
  })
})

describe('isOldestPeriod', () => {
  const NOW = new Date(2025, 11, 10, 1, 8).getTime()

  it('開始日が基準日の 1 年前の期間は、最古の期間とする', () => {
    assert.equal(isOldestPeriod('2024/12/10 - 2025/1/14', NOW), true)
  })

  it('開始日が 1 年前より前の期間は、最古の期間とする', () => {
    assert.equal(isOldestPeriod('2024/12/9 - 2025/1/14', NOW), true)
  })

  it('開始日が 1 年前の翌日の期間は、日付のずれを許して最古の期間とする', () => {
    assert.equal(isOldestPeriod('2024/12/11 - 2025/1/14', NOW), true)
  })

  it('開始日が 1 年前の翌々日以降の期間は、最古の期間としない', () => {
    assert.equal(isOldestPeriod('2024/12/12 - 2025/1/14', NOW), false)
    assert.equal(isOldestPeriod('2025/3/13 - 2025/4/14', NOW), false)
  })

  it('うるう日が基準日でも、1 年前の翌日までを最古の期間とする', () => {
    const leapDay = new Date(2028, 1, 29).getTime()
    assert.equal(isOldestPeriod('2027/3/2 - 2027/4/14', leapDay), true)
    assert.equal(isOldestPeriod('2027/3/3 - 2027/4/14', leapDay), false)
  })

  it('見出しが null、Loading...、日付として読めない場合は、最古の期間としない', () => {
    assert.equal(isOldestPeriod(null, NOW), false)
    assert.equal(isOldestPeriod('Loading...', NOW), false)
    assert.equal(isOldestPeriod('abc - def', NOW), false)
  })
})
