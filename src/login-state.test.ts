/* eslint-disable @typescript-eslint/no-floating-promises -- node:test の describe/it は戻り値を待つ必要がない */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isSignInPage } from '#/login-state.js'

describe('isSignInPage', () => {
  it('サインインページの URL なら入力欄がなくても真', () => {
    assert.equal(
      isSignInPage('https://moneyforward.com/users/sign_in', false),
      true
    )
  })

  it('クエリ文字列付きのサインインページの URL なら入力欄がなくても真', () => {
    assert.equal(
      isSignInPage('https://moneyforward.com/users/sign_in?from=cf', false),
      true
    )
  })

  it('メールアドレス入力欄があれば URL によらず真', () => {
    assert.equal(isSignInPage('https://moneyforward.com/', true), true)
  })

  it('サインインページ以外で入力欄もなければ偽', () => {
    assert.equal(isSignInPage('https://moneyforward.com/', false), false)
  })

  it('解釈できない URL は真', () => {
    assert.equal(isSignInPage('', false), true)
    assert.equal(isSignInPage('not a url', false), true)
  })

  it('クエリ文字列だけに sign_in を含む URL で入力欄がなければ偽', () => {
    assert.equal(
      isSignInPage('https://moneyforward.com/cf?from=sign_in', false),
      false
    )
  })
})
