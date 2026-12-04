/* eslint-disable @typescript-eslint/no-floating-promises -- node:test の describe/it は戻り値を待つ必要がない */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildLaunchOptions } from './launch-options'

const DEFAULT_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-accelerated-2d-canvas',
  '--no-first-run',
  '--no-zygote',
  '--disable-gpu',
]

describe('buildLaunchOptions', () => {
  it('環境変数も設定もなければ既定の起動オプションを返す', () => {
    const options = buildLaunchOptions({})
    assert.equal(options.executablePath, '/usr/bin/chromium-browser')
    assert.equal('userDataDir' in options, false)
    assert.equal(options.headless, true)
    assert.equal(options.slowMo, 100)
    assert.deepEqual(options.args, DEFAULT_ARGS)
  })

  it('CHROMIUM_PATH と USER_DATA_BASE を反映する', () => {
    const options = buildLaunchOptions({
      CHROMIUM_PATH: '/opt/chromium',
      USER_DATA_BASE: '/data/userdata',
    })
    assert.equal(options.executablePath, '/opt/chromium')
    assert.equal(options.userDataDir, '/data/userdata')
  })

  it('puppeteer 設定が環境変数由来の値を上書きする', () => {
    const options = buildLaunchOptions(
      { CHROMIUM_PATH: '/opt/chromium', USER_DATA_BASE: '/data/userdata' },
      { executablePath: '/custom/chrome', userDataDir: '/custom/profile' }
    )
    assert.equal(options.executablePath, '/custom/chrome')
    assert.equal(options.userDataDir, '/custom/profile')
  })

  it('puppeteer 設定に args がなければ既定の args を保つ', () => {
    const options = buildLaunchOptions({}, { headless: false })
    assert.equal(options.headless, false)
    assert.deepEqual(options.args, DEFAULT_ARGS)
  })

  it('puppeteer 設定に args があれば既定の args を置き換える', () => {
    const options = buildLaunchOptions({}, { args: ['--lang=ja'] })
    assert.deepEqual(options.args, ['--lang=ja'])
  })

  it('空文字列の環境変数は未設定と同じ結果になる', () => {
    const options = buildLaunchOptions({
      CHROMIUM_PATH: '',
      USER_DATA_BASE: '',
    })
    assert.deepEqual(options, buildLaunchOptions({}))
    assert.equal('userDataDir' in options, false)
  })

  it('呼び出しごとに独立した args を返す', () => {
    const first = buildLaunchOptions({})
    first.args?.push('--proxy-server=http://proxy.example')
    const second = buildLaunchOptions({})
    assert.deepEqual(second.args, DEFAULT_ARGS)
  })
})
