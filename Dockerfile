FROM ghcr.io/pnpm/pnpm:12.28.0-alpine AS pnpm

# Node.js のバイナリを取得するためのステージ
# zenika/alpine-chrome のベースに含まれる Node.js は古く、pnpm が必要とする node:sqlite (Node.js 22.5+) に対応しないため、node イメージの Node.js で置き換える
# pnpm は corepack を使わず、公式イメージ (pnpm ステージ) からコピーする
# バージョンはプロジェクトの .node-version に合わせてパッチバージョンまで固定する
# builder と prod-deps もこのステージから派生させ、runner にコピーする Node.js と同じ版でビルドする
FROM node:26.15.0-alpine AS node24

# ビルドと本番依存のインストールに共通の土台（pnpm と lockfile だけを持つ）
FROM node24 AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME/bin:$PATH"

COPY --from=pnpm /opt/pnpm /opt/pnpm
RUN ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm

WORKDIR /app

COPY pnpm-lock.yaml package.json pnpm-workspace.yaml ./

# TypeScript をコンパイルして dist/ を作る（devDependencies はこのステージだけに入る）
FROM base AS builder

RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch && \
  pnpm install --frozen-lockfile --offline

COPY tsconfig.json tsconfig.build.json ./
COPY src src

RUN pnpm run build

# 実行時に必要な本番依存だけをインストールする
# 全依存の pnpm fetch の後に --prod でインストールすると、node_modules/.pnpm に devDependencies が残るため、fetch も --prod にする
FROM base AS prod-deps

RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch --prod && \
  pnpm install --frozen-lockfile --offline --prod

FROM zenika/alpine-chrome:with-puppeteer-xvfb AS runner

# node ステージから Node.js のバイナリとモジュールをコピーして上書きする
# 注意: COPY --from はシンボリックリンクを解決してコピーするため、
# npm/npx のシンボリックリンクは RUN ステップで再作成する必要がある
COPY --from=node24 /usr/local/bin/node /usr/local/bin/node
COPY --from=node24 /usr/local/lib/node_modules /usr/local/lib/node_modules

# hadolint ignore=DL3002
USER root

# hadolint ignore=DL3018,DL3016
RUN apk upgrade --no-cache --available && \
  apk update && \
  apk add --update --no-cache tzdata x11vnc && \
  cp /usr/share/zoneinfo/Asia/Tokyo /etc/localtime && \
  echo "Asia/Tokyo" > /etc/timezone && \
  apk del tzdata && \
  ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
  ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

WORKDIR /app

# runner には pnpm、TypeScript のソース、devDependencies を入れない
COPY --from=prod-deps /app/package.json ./package.json
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

COPY entrypoint.sh ./
RUN chmod +x ./entrypoint.sh

ENV TZ=Asia/Tokyo
ENV NODE_ENV=production
ENV CONFIG_PATH=/data/config.json
ENV CHROMIUM_PATH=/usr/bin/chromium-browser
ENV LOG_DIR=/data/logs/
ENV USER_DATA_BASE=/data/userdata

ENTRYPOINT ["tini", "--"]
CMD ["/app/entrypoint.sh"]
