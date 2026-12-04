/**
 * サインインページを表示中かを返す。判断に迷う場合は、入力を試みる側（真）に倒す。
 *
 * @param url 現在のページの URL。パス（クエリとフラグメントを除く）に `sign_in` を含めば真。解釈できない URL も真
 * @param hasEmailField メールアドレス入力欄が存在するか
 * @returns サインインページなら true、ログイン済みと判断できるなら false
 */
export function isSignInPage(url: string, hasEmailField: boolean): boolean {
  if (hasEmailField) {
    return true
  }
  try {
    return new URL(url).pathname.includes('sign_in')
  } catch {
    return true
  }
}
