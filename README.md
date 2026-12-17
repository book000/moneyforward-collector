# moneyforward-collector

MoneyForward の入出金明細を Puppeteer で自動収集し、CSV、TSV、スクリーンショット（PNG）、HTML として保存するツールです。収集後に、全期間分を集約した `all.csv` と `all.tsv` も生成します。

## 動作の概要

1. 設定ファイルの認証情報で MoneyForward にログインする。`USER_DATA_BASE` で永続化したセッションが有効で、サインインページが表示されない場合は、ログイン済みとして入力を省略する。
2. 家計簿（`/cf`）の画面を開く。前回の実行が終了した期間が Cookie で引き継がれるため、今日を含む期間（最新の期間）が表示されていなければ、今月ボタンで最新の期間へ移動する。30 秒以内に最新の期間が表示されない場合は、収集失敗として扱う。その後、最古の期間に到達するまで前の期間へ遡りながら、期間ごとに明細を保存する。前の期間ボタンが 30 秒を通して無効のままか、プレミアムモーダル（1 年より前のデータはプレミアム会員のみという案内）が開くか、ボタンが有効なまま 30 秒以内に期間の見出しが切り替わらず、かつ見出しが最古の期間（開始日が実行日の 1 年前）であれば、最古の期間に到達したとして正常に終了する。前の期間ボタンの一時的な無効状態は最古の期間とみなさず、警告ログを出して遡りを続ける。最古と判断しても見出しが最古の期間でない場合は、収集失敗として扱う。見出しが `Loading...` の間は切り替え中として待ち、30 秒以内に切り替わらない場合は、収集失敗として扱う。
3. 保存済みの CSV と TSV を集約して `all.csv` と `all.tsv` を作る。

Docker コンテナでは、`entrypoint.sh` がビルド済みの `dist/main.js` を `node` で直接実行し、上記の処理を 1 時間ごとに繰り返します。コンテナの起動時や周期ごとにコンパイルはしません。失敗しても次の周期で再実行します。

## 必要なもの

- Docker（推奨）。ブラウザ自動化に Chromium を使うため、`Dockerfile` は `zenika/alpine-chrome:with-puppeteer-xvfb` をベースにしている。イメージのビルド時に TypeScript をコンパイルし、実行用のイメージにはビルド済みの JavaScript と本番依存だけを入れる（`pnpm` や TypeScript のソースは含まない）。
- Docker を使わず直接実行する場合は、Node.js（バージョンは `.node-version` を参照）、pnpm、Chromium（既定は `/usr/bin/chromium-browser`。`CHROMIUM_PATH` で変更できる）、書き込み可能な出力先ディレクトリ（既定は `/data`。`DATA_DIR` で変更できる）が必要。

## セットアップと実行

### 設定ファイル

`data/config.json` を作成します（`data/` は Git の管理対象外です）。

```json
{
  "moneyforward": {
    "base_url": "https://moneyforward.com",
    "mail_address": "<MoneyForward のメールアドレス>",
    "password": "<MoneyForward のパスワード>"
  },
  "proxy": {
    "server": "<プロキシサーバー URL>",
    "username": "<プロキシ認証のユーザー名>",
    "password": "<プロキシ認証のパスワード>"
  },
  "puppeteer": {}
}
```

| 項目 | 必須 | 説明 |
| --- | --- | --- |
| `moneyforward.mail_address` | はい | ログインに使うメールアドレス |
| `moneyforward.password` | はい | ログインに使うパスワード |
| `moneyforward.base_url` | いいえ | MoneyForward の URL。省略時は `https://moneyforward.com` |
| `proxy.server` | いいえ | 指定すると Chromium の `--proxy-server` に渡す |
| `proxy.username`、`proxy.password` | いいえ | 両方を指定したときだけプロキシ認証に使う |
| `puppeteer` | いいえ | Puppeteer の起動オプション。既定のオプションを上書きする |

設定ファイルには認証情報が含まれるため、コミットしないでください。

### Docker Compose で実行する

```bash
docker compose up --build
```

`compose.yaml` は、リポジトリ直下の `./data` をコンテナの `/data` にマウントします。設定ファイルは `/data/config.json`（`CONFIG_PATH`）から読み込まれ、出力もすべて `./data` 配下に保存されます。

### 環境変数

`Dockerfile` が設定する環境変数のうち、アプリケーションのコードが参照するのは `CONFIG_PATH`、`CHROMIUM_PATH`、`USER_DATA_BASE` です。`DATA_DIR` は `Dockerfile` では設定せず、未設定のとき `/data` を使います。空文字列の `CHROMIUM_PATH`、`USER_DATA_BASE`、`DATA_DIR` は未設定として扱います。

| 変数 | 説明 |
| --- | --- |
| `CONFIG_PATH` | 設定ファイルのパス。`Dockerfile` では `/data/config.json`。未設定時は実行ディレクトリの `config.json` |
| `CHROMIUM_PATH` | Chromium の実行ファイルのパス。`Dockerfile` では `/usr/bin/chromium-browser`。未設定時も `/usr/bin/chromium-browser` |
| `USER_DATA_BASE` | Chromium のユーザーデータ（プロファイル）のディレクトリ。`Dockerfile` では `/data/userdata`。設定するとログイン済みセッションの Cookie が保存され、次回以降の実行でログインを省略できる。未設定時は実行ごとの一時ディレクトリを使う |
| `DATA_DIR` | 出力先のディレクトリ。存在しなければ作成する。未設定時は `/data`。`CONFIG_PATH`、`LOG_DIR`、`USER_DATA_BASE` はこの値から導出されず、個別に指定する |
| `LOG_DIR` | `@book000/node-utils` のログ出力先。`Dockerfile` では `/data/logs/` |
| `SENTRY_DSN` | 設定すると、エラーが GlitchTip（Sentry 互換）へ送信される。未設定なら送信しない |

`SENTRY_DSN` と一緒に、`@book000/node-utils` が読むオプションの環境変数（`SENTRY_ENVIRONMENT`、`SENTRY_LOG_LEVEL`）も使えます。

`USER_DATA_BASE` を設定した場合、Chromium の異常終了で残ったロックなどが原因で次回の起動に失敗することがあります。その場合は、`USER_DATA_BASE` のディレクトリ（`Dockerfile` では `/data/userdata`）を削除してください。保存済みのセッションは失われ、次回の実行で再ログインします。`USER_DATA_BASE` を外した後も、このディレクトリの Cookie は残るため、不要なら手動で削除してください。

### ローカルで直接実行する

```bash
pnpm install
pnpm build   # dist/ にビルドする
pnpm start   # ビルド済みの dist/main.js を実行して 1 回だけ収集する（ビルドはしない）
pnpm dev     # ファイル変更を監視して再実行する
```

`pnpm start` はビルド済みの JavaScript を実行するだけです。1 回収集するには、先に `pnpm build` を実行してください。ソースを変更したら、`pnpm start` の前にもう一度 `pnpm build` が必要です。

`pnpm dev`（tsx）では、tsx（esbuild）が puppeteer-core の関数に `__name(...)` を差し込むため、ブラウザ上のクリック操作が `ReferenceError: __name is not defined` で失敗します。クリックを伴う処理の動作確認には、`pnpm build` の後に `pnpm start` を使ってください。

出力先は既定で `/data` です。書き込めない場合は、環境変数 `DATA_DIR` で変更してください（例: `pnpm build && DATA_DIR=./data CONFIG_PATH=./data/config.json pnpm start`）。

## 出力

出力先はすべて `DATA_DIR`（未設定時は `/data`）の配下です。ディレクトリは `DATA_DIR` 自体を含めて自動で作成されます。以下の表は `DATA_DIR` が未設定の場合のパスで、設定した場合は `/data` をその値に読み替えます。

| パス | 内容 |
| --- | --- |
| `/data/csv/<期間>.csv` | 期間ごとの明細（CSV） |
| `/data/tsv/<期間>.tsv` | 期間ごとの明細（TSV） |
| `/data/screenshot/<期間>.png` | 期間ごとの画面全体のスクリーンショット |
| `/data/html/<期間>.html` | 期間ごとの HTML。`href` と `src` の値のうち `/` で始まるものは絶対 URL に置換される。`/cf` は `base_url` を前置した `https://moneyforward.com/cf` になり、`base_url` の末尾の `/` は有無を問わない。`//cdn.example/a.js` のような `//` で始まる値は、`base_url` のスキームを引き継いだ `https://cdn.example/a.js` になる |
| `/data/screenshot/login-failed-<日時>.png`、`/data/html/login-failed-<日時>.html` | ログインに失敗したときだけ保存する、その時点の画面のスクリーンショットと HTML。`<日時>` は実行日時の `YYYYMMDD-HHmmss`（ローカル時刻）で、上書きされない。保存に失敗しても、元のログインの例外は隠れない |
| `/data/all.csv` | 全期間を集約した CSV |
| `/data/all.tsv` | 全期間を集約した TSV |
| `/data/spreadsheet/csv/<期間>.csv`、`/data/spreadsheet/tsv/<期間>.tsv` | 表計算ソフト向けの期間別ファイル |
| `/data/spreadsheet/all.csv`、`/data/spreadsheet/all.tsv` | 表計算ソフト向けの集約ファイル |

`<期間>` は、画面に表示された期間の開始日と終了日を使った `YYYYMMDD - YYYYMMDD` 形式です。

`all.csv` と `all.tsv` は、各期間のファイルから `日付`、`内容`、`金額`、`保有金融機関`、`メモ`、`大項目`、`中項目` の 7 列を取り出し、日付に年を補ったものです。

従来の CSV / TSV は元のセル値を保持し、集約にも使用します。数式を含む場合があるため、表計算ソフトでは開かないでください。`spreadsheet` 配下では、先頭が `=`、`+`、`-`、`@`、タブ、復帰のセルにアポストロフィを付けます。ただし金額列の数値は負数を含めて保持し、数値以外は同様にエスケープします。表計算ソフトやインポート方法によって解釈が異なるため、利用環境で確認してください。アポストロフィはファイルの値に含まれ、元データとの往復には使えません。過去に保存した期間ファイルからも次回の実行時に集約版を生成しますが、期間別の表計算ソフト向けファイルは再収集時に生成します。

期間が重なるファイルに同じ取引が含まれるため、日付ごとに、その日付を含む最新の期間ファイル（ファイル名の開始日が大きいもの）の行だけを採用して重複を除きます。同じ期間ファイル内に同一日・同内容・同金額の取引が複数ある場合は、その件数を保ちます。

## 開発

```bash
pnpm lint   # prettier、eslint、tsc
pnpm fix    # prettier と eslint の自動修正
pnpm test   # CSV / TSV のシリアライズとパース、集約時の重複除去、期間切り替えの判定、起動オプションの組み立て、サインインページの判定、収集と保存と集約（偽のページと仮想時計を使い、ブラウザなしで実行）、Dockerfile と `package.json` の pnpm のバージョンの一致のテスト
```

開発時の指針は [AGENTS.md](AGENTS.md) を参照してください。

## ライセンス

MIT（`package.json` の `license` フィールドによる）
