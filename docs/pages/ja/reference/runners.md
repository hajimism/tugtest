# テストランナー

tug 自体は Bun 1.4 以上で動きます。`--runner auto` はテストごとに `bun:test`、`vitest`、`@playwright/test`、`@jest/globals` からの import で判定します。それ以外は最寄りのパッケージの test スクリプトと依存関係を確認し、判定できなければ Bun を使います。ランナーはローカルに、Playwright 用ブラウザは必要に応じてインストールします。

```sh
tug find src/checkout.ts#submitOrder --runner vitest --tests tests/checkout --jobs 2 --timeout 2m
```

find の範囲は `--tests` で絞ります。到達結果を読む前に `failingFiles` を確認します。セットアップの問題は対象パッケージで同じテストを実行して調べます。並列実行でリソースが競合する場合は `--jobs` を減らします。

Bun、Vitest、Playwright は JUnit XML、Jest は JSON を読みます。例外やレポート欠落、タイムアウトでは[判定不能](/tugtest/ja/concepts/evidence/)になる場合があります。
