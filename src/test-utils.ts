import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'
import { Logger } from '@book000/node-utils'
import type { Clock } from '#/collect.js'

/** テスト中に記録したログ 1 件。 */
export interface LogRecord {
  level: 'info' | 'warn' | 'error'
  message: string
}

/**
 * 一時ディレクトリを作る。テストの終了時（失敗時を含む）に削除する。
 *
 * @param t テストコンテキスト
 * @returns 一時ディレクトリのパス
 */
export function createTempDir(t: TestContext): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mfc-'))
  t.after(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
  return directory
}

/**
 * `Logger.configure` を、呼び出しを記録するロガーへ差し替える。差し替えはテストの終了時に戻る。
 *
 * @param t テストコンテキスト
 * @returns 記録されたログ。呼び出しのたびに追記される
 */
export function mockLogger(t: TestContext): LogRecord[] {
  const records: LogRecord[] = []
  const fake = {
    info: (message: string) => {
      records.push({ level: 'info', message })
    },
    warn: (message: string) => {
      records.push({ level: 'warn', message })
    },
    error: (message: string) => {
      records.push({ level: 'error', message })
    },
  }
  // Logger は private メンバーを持つため、構造的に一致するフェイクは型で表せない
  t.mock.method(Logger, 'configure', () => fake as unknown as Logger)
  return records
}

/**
 * 待つと時刻が進むだけで、実際には待たない時計を作る。
 *
 * @param start 開始時刻（ミリ秒）
 * @returns 仮想時計
 */
export function createVirtualClock(start = 0): Clock {
  let current = start
  return {
    now: () => current,
    sleep: (ms) => {
      current += ms
      return Promise.resolve()
    },
  }
}
