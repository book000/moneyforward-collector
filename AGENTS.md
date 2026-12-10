# AGENTS.md

AI コーディングエージェントとコントリビューター向けの指針です。`CLAUDE.md` はこのファイルを取り込み、`.github/copilot-instructions.md` はレビュー観点を補足します。

## Language

- 成果物は**日本語**で書く。コミットメッセージの description、PR / Issue のタイトルと本文、レビューコメント、コード内コメントと docstring、ドキュメント（`README.md`、`AGENTS.md` など）が対象。
- 日本語と英数字の間には半角スペースを入れる。
- 例外（そのまま残す）: 引用、技術的な識別子、生成ファイル、外部由来のテキスト。MoneyForward の画面と出力ファイルに由来する日本語（集約ファイルのヘッダ `日付`、`内容`、`金額`、`保有金融機関`、`メモ`、`大項目`、`中項目` など）は仕様の一部なので変更しない。`package.json` の記述は英語。`.github/copilot-instructions.md` は GitHub Copilot 向けの短いチェックリストで、英語で書く。
- 実行時メッセージ（ログ、エラー）は英語。
- 過去のコミットの言語を変えるために Git 履歴を書き換えない。

## Overview

MoneyForward の入出金明細を Puppeteer で収集し、CSV、TSV、スクリーンショット（PNG）、HTML として保存する TypeScript 製ツール。収集後に全期間分を集約した `all.csv` と `all.tsv` も生成する。集約ファイルは大項目と中項目の列を含み、期間が重なるファイル間の重複行は除去する。元の CSV / TSV に加え、`spreadsheet` 配下に数式をエスケープした表計算ソフト向けファイルを生成する。Docker コンテナでは `entrypoint.sh` が 1 時間ごとに再実行する。

## Commands

```bash
pnpm install       # 依存関係のインストール（preinstall の only-allow で pnpm 以外は拒否される）
pnpm build         # tsc -p tsconfig.build.json で dist/ にビルド
pnpm start         # ビルドして node ./dist/main.js を実行
pnpm dev           # tsx watch で src/main.ts を実行（ブラウザのクリック操作の確認には使えない）
pnpm test          # tsx --test による node:test のテスト（`src/csv.test.ts`、`src/aggregate.test.ts`、`src/period.test.ts`、`src/html.test.ts`、`src/launch-options.test.ts`、`src/login-state.test.ts`、`src/collect.test.ts`、`src/save-all.test.ts`）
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
- `src/period.ts`: 期間切り替え待ちの判定（`isPeriodChanged`、`judgeAfterTimeout`）。見出しが `Loading...` の間は切り替わったとみなさず、タイムアウト後も見出しが変わらなければ最古の期間と判定する。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/period.test.ts`: `src/period.ts` のテスト。
- `src/html.ts`: HTML の `href` と `src` の `/` で始まる属性値を絶対 URL に書き換える `toAbsoluteUrls`。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/html.test.ts`: `src/html.ts` のテスト。
- `src/launch-options.ts`: Puppeteer の起動オプションを組み立てる `buildLaunchOptions(env, puppeteerConfig)`。優先順位は、既定値、環境変数 `CHROMIUM_PATH` と `USER_DATA_BASE`、設定ファイルの `puppeteer` の順に高くなる。空文字の環境変数は未設定として扱い、既定の `args` は呼び出しごとに新しい配列を返す（`config.puppeteer` で `args` を指定すると既定値を置き換える）。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/launch-options.test.ts`: `src/launch-options.ts` のテスト。
- `src/login-state.ts`: サインインページかどうかの判定 `isSignInPage(url, hasEmailField)`。メールアドレス入力欄がある、URL のパスに `sign_in` を含む、URL を解釈できない、のいずれかなら `true`。`false` は永続化されたセッションでログイン済みであることを示し、`login()` はサインインを省略する。`src/main.ts` はインポート時に実行されるため、テストできるように分離している。
- `src/login-state.test.ts`: `src/login-state.ts` のテスト。
- `src/collect.ts`: 期間ごとの収集と保存、集約ファイルの生成。`Config`、`CollectorElement`、`CollectorPage`（Puppeteer の `Page` を代入できる最小限のページのインターフェース）、`Clock` と `realClock`（待機と現在時刻。テストでは仮想時計に差し替える）、`CollectOptions`（`{ dataDir, clock? }`）、`save`、`cf`、`getYear`、`saveAll`、`saveAllCsv`、`saveAllTsv`、`mkdirs` を公開する。環境変数を読み取らず、インポート時の副作用もない。
- `src/collect.test.ts`: `src/collect.ts` の `mkdirs`、`save`、`cf` のテスト。偽のページ（`CollectorPage`）と仮想時計を使う。
- `src/save-all.test.ts`: `src/collect.ts` の `getYear`、`saveAllCsv`、`saveAllTsv` のテスト。年またぎ、期間が重なる行の除去、スキップするファイル、旧形式のファイルへのフォールバック（ログにセルの値を含めないこと）を確認する。
- `src/test-utils.ts`: テスト用のヘルパー（一時ディレクトリ、`Logger.configure` のモック、仮想時計）。テストファイルではない。
- `tsconfig.build.json`: `tsconfig.json` を継承し、テストと `src/test-utils.ts` を除外してビルドする（出力先は `dist/`）。
- `Dockerfile`、`compose.yaml`、`entrypoint.sh`: コンテナでの定期実行用。
- `.github/workflows/`: Node CI（`nodejs-ci-pnpm.yml`）と Docker イメージのビルド（`docker.yml`）。どちらも `book000/templates` の再利用ワークフローを呼び出す。

`src/main.ts` はインポート時に実行されるためテストできない。テストが必要な処理は、`src/collect.ts`、`src/csv.ts`、`src/aggregate.ts`、`src/period.ts`、`src/html.ts`、`src/launch-options.ts`、`src/login-state.ts` のように、副作用のないモジュールへ切り出す。

## Conventions

- TypeScript、pnpm、ESLint（`@book000/eslint-config`）、Prettier を使う。
- ログは `@book000/node-utils` の `Logger` で出力し、`console.log` は使わない。
- `tsconfig.json` で `skipLibCheck` を有効にして型エラーを回避しない。
- 関数とインターフェースには JSDoc を書く。
- 設定は `CONFIG_PATH` 環境変数で指定する JSON ファイルで管理する。環境変数 `DATA_DIR`、`CHROMIUM_PATH`、`USER_DATA_BASE` も読み取る。認証情報やプロキシ情報をコード、ログ、コミットへ含めない。
- テストは CSV / TSV の入出力（`src/csv.ts`）、集約ロジック（`src/aggregate.ts`）、期間切り替えの判定（`src/period.ts`）、HTML の URL 書き換え（`src/html.ts`）、Puppeteer の起動オプション（`src/launch-options.ts`）、サインインページの判定（`src/login-state.ts`）、ページ操作を除く収集と保存（`src/collect.ts` の `save`、`cf`、`saveAll`）が対象。これらを変更するときは、対応するテストファイル（`src/csv.test.ts`、`src/aggregate.test.ts`、`src/period.test.ts`、`src/html.test.ts`、`src/launch-options.test.ts`、`src/login-state.test.ts`、`src/collect.test.ts`、`src/save-all.test.ts`）にテストを追加する。`src/collect.ts` のテストは偽のページを使うため、実際の MoneyForward の画面に対するブラウザ操作は実環境で手動確認する。
- 本番は tsx ではなく、ビルドした JS を node で実行する（`pnpm start`）。tsx（esbuild の keepNames）が `node_modules` の puppeteer-core の関数に `__name(...)` を差し込み、`ElementHandle.click()` がブラウザ上で `ReferenceError: __name is not defined` になるため。
- `entrypoint.sh` の `pnpm start || true` は、失敗しても定期実行を続けるための意図的な設計。
- コミットは [Conventional Commits](https://www.conventionalcommits.org/)、ブランチは [Conventional Branch](https://conventional-branch.github.io)（`feat/...`、`fix/...`）に従う。
- Renovate が作成した PR にコミットしない。
- 実際の MoneyForward アカウントの認証情報や取引データを、コード、テスト、ドキュメント、PR に含めない。

## Docs

コマンド、設定項目、環境変数、出力形式を変更したときは、`README.md` とこのファイルを合わせて更新する。
