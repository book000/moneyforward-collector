/** 期間切り替え待ちのタイムアウト後の状態。 */
export type PeriodChangeResult = 'changed' | 'oldest' | 'loading' | 'unknown'

/** 期間の切り替え中に見出しへ表示される文字列。 */
export const LOADING_HEADING = 'Loading...'

/**
 * 見出しが次の期間に切り替わったかを返す。
 * 見出しの比較は前後の空白を除いて行う。
 *
 * @param before 前の期間へ移動する前の見出し
 * @param current 現在の見出し
 * @returns 現在の見出しが `null`、`before` と同じ、または `Loading...` なら false
 */
export function isPeriodChanged(
  before: string | null,
  current: string | null
): boolean {
  if (current === null) {
    return false
  }
  const heading = current.trim()
  return heading !== LOADING_HEADING && heading !== before?.trim()
}

/**
 * 見出しの期間が、指定した時刻を含むかを返す。
 * 見出しは `YYYY/MM/DD - YYYY/MM/DD` 形式で、開始日の 0 時から終了日の翌日の 0 時の手前までを期間とみなす。
 * 日付はプロセスのローカルタイムゾーンで読む。
 *
 * @param heading 期間の見出し
 * @param now 時刻（ミリ秒）
 * @returns 期間が `now` を含めば true。見出しが `null`、`Loading...`、日付として読めない場合は false
 */
export function isPeriodContaining(
  heading: string | null,
  now: number
): boolean {
  const dates = heading?.split(' - ')
  if (dates?.length !== 2) {
    return false
  }
  const start = new Date(dates[0])
  const end = new Date(dates[1])
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return false
  }
  const endExclusive = new Date(
    end.getFullYear(),
    end.getMonth(),
    end.getDate() + 1
  )
  return start.getTime() <= now && now < endExclusive.getTime()
}

/**
 * 見出しの期間が、最古の期間（開始日が基準日の 1 年前）かを返す。
 * サイトとプロセスの日付のずれを許すため、開始日が 1 年前の翌日以前なら最古とみなす。
 * 日付はプロセスのローカルタイムゾーンで読む。
 *
 * @param heading 期間の見出し
 * @param now 基準の時刻（ミリ秒）
 * @returns 最古の期間なら true。見出しが `null`、`Loading...`、日付として読めない場合は false
 */
export function isOldestPeriod(heading: string | null, now: number): boolean {
  const start = new Date(heading?.split(' - ', 1)[0] ?? NaN)
  if (Number.isNaN(start.getTime())) {
    return false
  }
  const today = new Date(now)
  const limit = new Date(
    today.getFullYear() - 1,
    today.getMonth(),
    today.getDate() + 1
  )
  return start.getTime() <= limit.getTime()
}

/**
 * 切り替え待ちがタイムアウトした後に、現在の見出しから状態を判定する。
 * 見出しの比較は前後の空白を除いて行う。
 *
 * @param before 前の期間へ移動する前の見出し
 * @param current タイムアウト後の見出し
 * @returns 判定結果。`before` と同じ見出しなら `oldest`、`Loading...` なら `loading`、
 * 別の見出しなら `changed`。どちらかが `null` で判定できない場合は `unknown`
 */
export function judgeAfterTimeout(
  before: string | null,
  current: string | null
): PeriodChangeResult {
  if (before === null || current === null) {
    return 'unknown'
  }
  const heading = current.trim()
  if (heading === LOADING_HEADING) {
    return 'loading'
  }
  return heading === before.trim() ? 'oldest' : 'changed'
}
