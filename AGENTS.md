# AGENTS.md

AI コーディングエージェントとコントリビューター向けの指針です。`CLAUDE.md` はこのファイルを取り込み、`.github/copilot-instructions.md` はレビュー観点を補足します。

## Language

- 成果物は**日本語**で書く。コミットメッセージの description、PR / Issue のタイトルと本文、レビューコメント、コード内コメントと docstring、ドキュメント（`README.md`、`AGENTS.md` など）が対象。
- 日本語と英数字の間には半角スペースを入れる。
- 例外（そのまま残す）: 引用、技術的な識別子、生成ファイル、外部由来のテキスト。MoneyForward の画面と出力ファイルに由来する日本語（集約ファイルのヘッダ `日付`、`内容`、`金額`、`保有金融機関`、`メモ`、`大項目`、`中項目` など）は仕様の一部なので変更しない。`package.json` の記述は英語。`.github/copilot-instructions.md` は GitHub Copilot 向けの短いチェックリストで、英語で書く。
- 実行時メッセージ（ログ、エラー）は英語。
- 過去のコミットの言語を変えるために Git 履歴を書き換えない。

## Overview

MoneyForward の入出金明細を Puppeteer で収集し、CSV、TSV、スクリーンショット（PNG）、HTML として保存する TypeScript 製ツール。収集後に全期間分を集約した `all.csv` と `all.tsv` も生成する。集約ファイルは大項目と中項目の列を含み、期間が重なるファイル間の重複行は除去する。元の CSV / TSV に加え、`spreadsheet` 配下に数式をエスケープした表計算ソフト向けファイルを生成する。Docker コンテナでは `entrypoint.sh` が、ビルド済みの `dist/main.js` を `node` で直接 1 時間ごとに再実行する（起動時にコンパイルしない）。

## Commands

```bash
pnpm install       # 依存関係のインストール（preinstall の only-allow で pnpm 以外は拒否される）
pnpm build         # tsc -p tsconfig.build.json で dist/ にビルド
pnpm start         # ビルド済みの JS だけを node dist/main.js で実行する（ビルドはしないため、先に pnpm build を実行する）
pnpm dev           # tsx watch で src/main.ts を実行（ブラウザのクリック操作の確認には使えない）
pnpm test          # tsx --test による node:test のテスト（`src/csv.test.ts`、`src/aggregate.test.ts`、`src/period.test.ts`、`src/html.test.ts`、`src/launch-options.test.ts`、`src/login-state.test.ts`、`src/collect.test.ts`、`src/save-all.test.ts`、`src/dockerfile-pnpm.test.ts`）
pnpm lint          # prettier --check、eslint、tsc を実行
pnpm fix           # prettier --write と eslint --fix を実行
```

コミット前に `pnpm lint` と `pnpm test` を実行する。Node.js と pnpm のバージョンは `.node-version` と `package.json` の `packageManager` で固定している。

## Structure

- `src/main.ts`: エントリーポイント。環境変数 `DATA_DIR`（既定値 `/data`）と `CONFIG_PATH` を読み取り、ブラウザを起動して `login()` を実行し、`src/collect.ts` の関数を `{ dataDir: DATA_DIR }` で呼び出して収集と集約ファイルの生成を行う。
- `src/csv.ts`: CSV / TSV のシリアライズとパース。副作用がなくテストできるように分離している。旧形式（ダブルクォート未エスケープ）のファイルは旧パーサへフォールバックする。
- `src/csv.test.ts`: `src/csv.ts` のテスト。
- `src/aggregate.ts`: 集約ファイルの重複除去（`dropOverlappedRows`）。日付ごとに、その日を期間に含む最新の期間ファイル（ファイル名 `YYYYMMDD - YYYYMMDD` の開始日が大きいもの）の行だけを残す。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/aggregate.test.ts`: `src/aggregate.ts` のテスト。
- `src/period.ts`: 期間の判定（`isPeriodChanged`、`judgeAfterTimeout`、`isPeriodContaining`、`isOldestPeriod`）。`isPeriodContaining` は、見出しの期間が指定した時刻を含むかを返し、`cf` が最新の期間（今日を含む期間）の判定に使う。期間切り替え待ちでは、見出しが `Loading...` の間は切り替わったとみなさず、タイムアウト後も見出しが変わらなければ最古の期間の候補と判定し（`judgeAfterTimeout` は `oldest` を返す）、`cf` が `isOldestPeriod` で確認する。`isOldestPeriod(heading, now)` は、見出しの期間が最古の期間か（開始日が、`now` の 1 年前の日付の翌日以前か。サイトとプロセスの日付の 1 日のずれを許容する）を返し、`cf` が最古と判定した期間が本当に最古かの確認に使う。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/period.test.ts`: `src/period.ts` のテスト。
- `src/html.ts`: HTML の `href` と `src` の `/` で始まる属性値を絶対 URL に書き換える `toAbsoluteUrls`。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/html.test.ts`: `src/html.ts` のテスト。
- `src/launch-options.ts`: Puppeteer の起動オプションを組み立てる `buildLaunchOptions(env, puppeteerConfig)`。優先順位は、既定値、環境変数 `CHROMIUM_PATH` と `USER_DATA_BASE`、設定ファイルの `puppeteer` の順に高くなる。空文字の環境変数は未設定として扱い、既定の `args` は呼び出しごとに新しい配列を返す（`config.puppeteer` で `args` を指定すると既定値を置き換える）。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/launch-options.test.ts`: `src/launch-options.ts` のテスト。
- `src/login-state.ts`: サインインページかどうかの判定 `isSignInPage(url, hasEmailField)`。メールアドレス入力欄がある、URL のパスに `sign_in` を含む、URL を解釈できない、のいずれかなら `true`。`false` は永続化されたセッションでログイン済みであることを示し、`login()` はサインインを省略する。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/login-state.test.ts`: `src/login-state.ts` のテスト。
- `src/collect.ts`: 期間ごとの収集と保存、集約ファイルの生成。`cf` は開始時に、最新の期間が表示されていなければ今月ボタン（`button.fc-button-today`）で最新の期間へ移動し、30 秒以内に表示されなければ例外を投げる。`cf` は、次のいずれかのときに最古の期間に到達したとみなす。前の期間ボタン（`button.fc-button-prev`）が 30 秒間ずっと無効のままのとき（500 ms ごとに読み直し、有効に戻っていれば警告ログを出して遡りを続ける）。プレミアムモーダル（`#js-premium-modal`）が開いているとき（1 年より古い期間では前の期間ボタンを覆うため）。ボタンが有効なのに見出しが変わらないとき。いずれの場合も見出しが `isOldestPeriod` を満たさなければ例外を投げ（収集の失敗）、満たせば正常に終了する。`saveLoginFailure` は、`login()` の失敗時に、その時点の画面を `screenshot/login-failed-YYYYMMDD-HHmmss.png` と `html/login-failed-YYYYMMDD-HHmmss.html`（ローカル時刻）へ保存し、保存に失敗しても例外を投げず警告ログだけを出す（`login()` の本来の例外を隠さないため）。`Config`、`CollectorElement`、`CollectorPage`（Puppeteer の `Page` を代入できる最小限のページのインターフェース）、`Clock` と `realClock`（待機と現在時刻。テストでは仮想時計に差し替える）、`CollectOptions`（`{ dataDir, clock? }`）、`save`、`saveLoginFailure`、`cf`、`getYear`、`saveAll`、`saveAllCsv`、`saveAllTsv`、`mkdirs` を公開する。環境変数を読み取らず、インポート時の副作用もない。
- `src/collect.test.ts`: `src/collect.ts` の `mkdirs`、`save`、`saveLoginFailure`、`cf` のテスト。偽のページ（`CollectorPage`）と仮想時計を使い、偽のページはプレミアムモーダルも再現できる。
- `src/save-all.test.ts`: `src/collect.ts` の `getYear`、`saveAllCsv`、`saveAllTsv` のテスト。年またぎ、期間が重なる行の除去、スキップするファイル、旧形式のファイルへのフォールバック（ログにセルの値を含めないこと）を確認する。
- `src/dockerfile-pnpm.test.ts`: `Dockerfile` の `FROM ghcr.io/pnpm/pnpm:<version>-alpine AS pnpm` の pnpm バージョン、`package.json` の `packageManager`、`.devcontainer/devcontainer.json` の 3 か所が一致することを確認するテスト。これらのファイルを読むだけで、実行時のモジュールではない。
- `src/test-utils.ts`: テスト用のヘルパー（一時ディレクトリ、`Logger.configure` のモック、仮想時計）。テストファイルではない。
- `tsconfig.build.json`: `tsconfig.json` を継承し、テストと `src/test-utils.ts` を除外してビルドする（出力先は `dist/`）。
- `Dockerfile`、`compose.yaml`、`entrypoint.sh`: コンテナでの定期実行用。`Dockerfile` はマルチステージビルドで、builder（`pnpm run build` で `dist/` を生成）、prod-deps（`pnpm fetch --prod` と `pnpm install --prod` で本番依存だけを導入）、runner（`zenika/alpine-chrome` に `node:26.15.0-alpine` の Node.js 26.15.0 をコピー）からなる。runner はビルド済みの JS（`dist/`）、本番依存の `node_modules`、`package.json`、`entrypoint.sh` だけを持ち、pnpm、TypeScript のソース、devDependencies は含まない。`entrypoint.sh` は `node dist/main.js` を 1 時間ごとに実行する。
- `.github/workflows/`: Node CI（`nodejs-ci-pnpm.yml`）と Docker イメージのビルド（`docker.yml`）。どちらも `book000/templates` の再利用ワークフローを呼び出す。

`src/main.ts` はインポート時に実行されるためテストできない。テストが必要な処理は、`src/collect.ts`、`src/csv.ts`、`src/aggregate.ts`、`src/period.ts`、`src/html.ts`、`src/launch-options.ts`、`src/login-state.ts` のように、副作用のないモジュールへ切り出す。

## Conventions

- TypeScript、pnpm、ESLint（`@book000/eslint-config`）、Prettier を使う。
- ログは `@book000/node-utils` の `Logger` で出力し、`console.log` は使わない。
- `tsconfig.json` で `skipLibCheck` を有効にして型エラーを回避しない。
- 関数とインターフェースには JSDoc を書く。
- 設定は `CONFIG_PATH` 環境変数で指定する JSON ファイルで管理する。環境変数 `DATA_DIR`、`CHROMIUM_PATH`、`USER_DATA_BASE` も読み取る。認証情報やプロキシ情報をコード、ログ、コミットへ含めない。
- テストは CSV / TSV の入出力（`src/csv.ts`）、集約ロジック（`src/aggregate.ts`）、期間切り替えの判定（`src/period.ts`）、HTML の URL 書き換え（`src/html.ts`）、Puppeteer の起動オプション（`src/launch-options.ts`）、サインインページの判定（`src/login-state.ts`）、ページ操作を除く収集と保存（`src/collect.ts` の `save`、`saveLoginFailure`、`cf`、`saveAll`）が対象。これらを変更するときは、対応するテストファイル（`src/csv.test.ts`、`src/aggregate.test.ts`、`src/period.test.ts`、`src/html.test.ts`、`src/launch-options.test.ts`、`src/login-state.test.ts`、`src/collect.test.ts`、`src/save-all.test.ts`）にテストを追加する。`src/collect.ts` のテストは偽のページを使うため、実際の MoneyForward の画面に対するブラウザ操作は実環境で手動確認する。
- 本番は tsx ではなく、ビルドした JS を `node dist/main.js` で実行する（Docker の runner はこれを直接実行する。ローカルでは `pnpm start` が同等で、先に `pnpm build` が必要）。tsx（esbuild の keepNames）が `node_modules` の puppeteer-core の関数に `__name(...)` を差し込み、`ElementHandle.click()` がブラウザ上で `ReferenceError: __name is not defined` になるため。
- `entrypoint.sh` の `node dist/main.js || true` は、失敗しても定期実行を続けるための意図的な設計。
- `src/` 内部のインポートは、テストを含めてすべて `#/xxx.js` の形式で書く（`package.json` の `imports` が `"#/*": "./dist/*"`、`tsconfig.json` の `paths` が `#/*` を `./src/*` に対応づける）。サブパスインポートでは Node.js が拡張子を補完しないため、`.js` を省略した `#/xxx` は実行時に失敗する。tsconfig-paths などの実行時リゾルバーは追加せず、内部モジュールに相対パスのインポートも使わない。
- ビルド後のコードがインポートするパッケージ（`@book000/node-utils`、`csv-parse`、`csv-stringify`、`puppeteer-core` など）は `dependencies` に置く。ビルド、lint、テスト用のツールは `devDependencies` に置く。`Dockerfile` の pnpm のタグは `packageManager` と一致させる（`src/dockerfile-pnpm.test.ts` が検証する）。
- コミットは [Conventional Commits](https://www.conventionalcommits.org/)、ブランチは [Conventional Branch](https://conventional-branch.github.io)（`feat/...`、`fix/...`）に従う。
- Renovate が作成した PR にコミットしない。
- 実際の MoneyForward アカウントの認証情報や取引データを、コード、テスト、ドキュメント、PR に含めない。

## Docs

コマンド、設定項目、環境変数、出力形式を変更したときは、`README.md` とこのファイルを合わせて更新する。
