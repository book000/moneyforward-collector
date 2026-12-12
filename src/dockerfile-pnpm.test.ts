/* eslint-disable @typescript-eslint/no-floating-promises -- node:test の describe/it は戻り値を待つ必要がない */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'

// pnpm test はリポジトリ直下で実行される
const root = process.cwd()

/**
 * リポジトリ直下のファイルを読み込む。
 *
 * @param file リポジトリ直下からの相対パス
 * @returns ファイルの内容
 */
function read(file: string): string {
  return fs.readFileSync(path.join(root, file), 'utf8')
}

/**
 * 正規表現の最初のキャプチャグループ（pnpm のバージョン）を取り出す。一致しなければテストを失敗させる。
 *
 * @param text 検索対象の文字列
 * @param pattern キャプチャグループを 1 つ持つ正規表現
 * @param label 失敗時に表示する対象の名前
 * @returns pnpm のバージョン
 */
function extractVersion(text: string, pattern: RegExp, label: string): string {
  const match = pattern.exec(text)
  assert.ok(match, `${label} から pnpm のバージョンを取得できない`)
  return match[1]
}

describe('pnpm のバージョン', () => {
  it('Dockerfile、package.json の packageManager、devcontainer が一致する', () => {
    const dockerfile = extractVersion(
      read('Dockerfile'),
      /^FROM ghcr\.io\/pnpm\/pnpm:(\d+\.\d+\.\d+)-alpine AS pnpm$/m,
      'Dockerfile'
    )
    const packageJson: { packageManager: string } = JSON.parse(
      read('package.json')
    )
    const packageManager = extractVersion(
      packageJson.packageManager,
      /^pnpm@(\d+\.\d+\.\d+)/,
      'package.json の packageManager'
    )
    const devcontainer = extractVersion(
      read('.devcontainer/devcontainer.json'),
      /npm install -g pnpm@(\d+\.\d+\.\d+)/,
      '.devcontainer/devcontainer.json'
    )

    assert.equal(dockerfile, packageManager)
    assert.equal(devcontainer, packageManager)
  })
})
