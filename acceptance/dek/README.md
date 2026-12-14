# 受け入れ：dek `b5db9910`

ct の `prove` の判定を、試作 `ctp` の段 1 と同じ題材と正解で確かめた記録です。

- 題材: dek main `b5db9910`。`dek-ctp`（dek の worktree）から `git archive b5db9910` で取り出し、作業用の場所で `git init` して 1 コミットにした。dek と `dek-ctp` には書き込んでいない
- 台帳: [`confidence/dek.yaml`](confidence/dek.yaml)。`dek-ctp` の `confidence/dek.yaml` を ct の形に書き直したもの。何を変えたかは、ファイルの先頭に書いた
- 正解: [`truth.yaml`](truth.yaml)。`dek-ctp` の `tools/ctp/experiments/truth.yaml` をそのまま写した。ctp を dek で動かす前に書かれたもの
- ct: この PR の `src/`
- Bun 1.4.4、macOS（arm64）

## 動かし方

```sh
git -C <dek> archive b5db9910 | tar -x -C <work>
cd <work> && git init -q && git add -A && git commit -qm "dek b5db9910"
bun install --frozen-lockfile
mkdir -p confidence && cp <ct>/acceptance/dek/confidence/dek.yaml confidence/
bun <ct>/src/cli.ts check
MISE_NODE_VERSION=24.22.3 MISE_RUMDL_VERSION=0.3.0 bun <ct>/src/cli.ts prove --json --timeout 300s > prove.json
bun <ct>/acceptance/compare.ts prove.json <ct>/acceptance/dek/truth.yaml
```

## 結果

3 回実行して、3 回とも同じ判定でした。

```
                      判定: held          判定: unreached     判定: survived      判定: undetermined
正解: held              2                 0                 0                 0
正解: unreached         0                 3                 0                 0
正解: survived          0                 0                 5                 0
正解: undetermined      0                 0                 0                 1

偽の保持: 0 件
食い違い: なし
```

| 回  | 所要時間 | テストの実行 |
| --- | -------- | ------------ |
| 1   | 27.9 秒  | 27 回        |
| 2   | 24.4 秒  | 27 回        |
| 3   | 24.3 秒  | 27 回        |

- 検出された壊し方は 4 つ（`rail-hidden` の「真にする」、`rail-key` の 2 つ、`rooms-keep-clamped`）。落ちたテストの失敗は、すべてアサーションの失敗だった。時間切れ、遅すぎ、2 回で食い違ったものは 0 件
- 正解のない `control#browser-reach`（到達だけの対照）は、3 回とも http だけで到達した。実ブラウザからの到達
- 届いた受け口（`via`）は回によって違った。Bun のプロセスからの http は、届かない回があった（file だけに届いたのは、1 回目の `rooms-keep-clamped` と `invalid-break`、3 回目の `rail-hidden-when-presenting` と `rooms-keep-clamped`。2 回目はすべて両方に届いた）。どの回も file には届いていたので、判定には効いていない

## 試作との違いで、判定に効きうるもの

- 生成した壊し方を当てた。試作は台帳の手書きの壊し方だけだった。たとえば `start#rail-hidden-when-presenting` には、項を落とす 2 つ、偽にする、真にするの 4 つが当たった（試作は 1 つ）。生存が 1 つでもあれば素通りなので、判定は変わらなかった
- `control#invalid-break` は `generate: false` で、手書きの無効な壊し方だけを当てた。生成を止めなければ、`return;` の壊し方で検出され、保持になる
- 到達は 1 回だけ測った。試作は 3 回
- 検出は、もう一度壊して、同じテストが時間切れ以外の理由で落ちたときだけ数えた

## 色付きログの回帰を再現する（a8da6ca）

上記の旧版の受け入れ記録とは独立した実験です。tugtest のルートで依存関係のインストール後、該当コミットと親を含むローカルの dek を指定します。

```sh
bun acceptance/dek/replay.ts /path/to/dek
```

一時ディレクトリに修正後のソースとテストヘルパーを展開します。対象は `src/core/sandbox.ts#launchLines` です。`tests/core/sandbox.test.ts` だけを親コミット版と修正後の版で入れ替えます。ブラウザーは起動せず、Playwright 未インストール時の任意テストはスキップされます。

| テスト     | 通常実行 | 自動生成した Bun.stripANSI の省略             | find の実行回数（テスト） |
| ---------- | -------- | --------------------------------------------- | ------------------------: |
| 親コミット | 成功     | survived                                      |                         7 |
| 修正後     | 成功     | detected（色付きログの期待値が2回とも不一致） |                         8 |

Bun 1.4.4、macOS arm64 で確認。スクリプトは対象の変更が生成されない場合、通常実行が失敗する場合、判定や検出したテストが期待と異なる場合に失敗します。対象関数は修正で新設されました。修正箇所を既知として回帰テストの効果を測る実験であり、未知のバグの発見率は測っていません。

## Git 履歴からの復元と継続検査

```sh
bun acceptance/dek/capture.ts /path/to/dek
```

対象コミットと親があるローカル clone を指定します。スクリプトは一時 clone で修正時点の src、テストヘルパー、対象テストを展開します。対象関数だけを以前の実装に戻す変更を自動抽出し、新旧のテストファイルで比較します。Bun 1.4.4、macOS arm64 で以下を確認しました。

| 修正                   | 関数               | 親のテスト      | 修正後   | capture の実行回数 |
| ---------------------- | ------------------ | --------------- | -------- | -----------------: |
| a8da6ca 色付きログ     | chromiumFailure    | survived        | detected |                  8 |
| a89f05f 文字の中央揃え | strays             | survived        | detected |                  8 |
| 081d535 背景色の扱い   | colorLeavesPicture | baseline-failed | detected |                  5 |

最初の2件では台帳を保存し、check、prove、guard を通します。次にテストだけを親の版へ戻すと通常テストは成功し、guard は回帰を検出して終了コード1を返します。3件目では親のテストが修正後の実装で失敗するため台帳を作りません。これらの条件をスクリプトで検査します。

調査時には別途 85ad05e の sectionTiming も試しました。旧関数が依存する speechChars が削除されているため、単独で戻すと例外になり検証できません。こちらは追加の依存関係が必要で、上記の自動実験には含めていません。対象は選定した修正に限られ、未知の障害の予防率や他ツールとの優劣は測っていません。
