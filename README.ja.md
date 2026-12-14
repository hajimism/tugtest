# tugtest

**一度直した不具合が戻ったら、今のテストで気づけますか？**

> **[English README (README.md)](./README.md)**

`tugtest`（コマンド名 `tug`）は TypeScript 向けのテスト検証 CLI です。Git に残る修正から、過去の不具合を再現する変更を取り出し、後の PR でもテストが検出できるか確認します。修正履歴がない箇所は `tug find --diff origin/main` で調べられます。

## 目的からコマンドを選ぶ

| 目的 | コマンド | 関連コマンド |
| --- | --- | --- |
| 修正したバグを守る | `capture` で過去の不具合を再現し、検出できるか確認 | `guard` で以後の PR でも検出力を確認 |
| PR を調べる | `find` で実装を一時的に壊し、テストの見逃しを探す | `audit` でテストや台帳の変更を静的に検査 |
| 保存した仕様を調べる | `check` で台帳の形式・参照・履歴を検査 | `prove` で指定した主張、または全件を実行 |
| 人に仕様を確認する | `ask` で未解決の質問を出す | `decide` で実際の回答を記録 |
| 使い方を調べる | `help` でコマンドとオプションを確認 | `guide` で Agent 向けの手順を生成 |

修正コミットがあれば `tug capture --fix HEAD --auto`、これからレビューする差分なら `tug find --diff origin/main` から始めます。各コマンドは個別に実行できます。`find` の終了コード0は探索完了を示し、見逃しがある場合も含みます。`prove` は対象全件での検出を求め、`guard` は保存した回帰や基準からの劣化を判定します。

## 修正を回帰テストで守る

Bun 1.4 以上と Git を用意し、リポジトリのルートで試せます。デモは一時ディレクトリで実行されます。

```sh
bun install --frozen-lockfile
bun run demo:capture
```

「100 以上は送料無料」という仕様に合わせて `> 100` を `>= 100` に直します。古いテストは 101、新しいテストは境界値の 100 を使います。

| テストの入力 | 修正後の実装 | 関数だけを旧実装に戻す |
| --- | --- | --- |
| 101 | 成功 | 2回とも成功。回帰を見逃す |
| 100 | 成功 | 2回とも期待値が不一致。回帰を検出 |

デモの最後でテストだけを 101 に戻すと通常テストは通りますが、検出力が落ちたため `tug guard` は CI を止めます。

### 自分のプロジェクトで使う

対象リポジトリのルートで実行します。以下の `tug` は、このリポジトリの `bun /path/to/tugtest/src/cli.ts` でも実行できます。過去のコードとテストが現在の環境で動くため、信頼できる履歴を使用してください。

```sh
tug capture --fix HEAD --auto
tug capture --fix HEAD --target src/order.ts#shipping --tests tests/order.test.ts --write
tug check && tug prove
tug guard
```

- 既定はプレビューです。単一の親を持つ修正コミットのうち、変更された既存関数と追加・変更されたテストファイルを各1つ選びます。候補が1つずつなら指定は不要です。対象の関数とテストファイルは修正時点の内容に合わせてください。
- 他のコードや依存関係は現在のまま、対象関数だけを親コミットと同じ内容に戻します。実際に戻すコードと失敗したテストを確認してから `--write` で保存します。既存の台帳は上書きしません。
- `--json` の `improved: true` は、修正後の実装で新旧テストが成功し、旧実装では旧テストが2回見逃し、新テストが2回検出した場合に限ります。親のテストが存在しない、到達しない、既に検出できていた場合は新テストの検証のみ成立します。通常実行の失敗や判定不能時には保存しません。
- 既定では保存した回帰は初回から毎回 `guard` が再検証します。対象テストや説明は更新できます。復元するコードや出典と識別子の不一致は `E108` です。実装が変わって再現できない場合は、根拠を記録して古い主張を廃止し、代わりの検証を用意します。
- 複数の関数を同時に戻す必要がある修正、自動的なリネーム追従には未対応です。[実際の修正を使った検証と失敗例](acceptance/dek/README.md)も参照してください。

### 一つの修正で二つの挙動が変わったら

`bun run demo:split` では、送料無料の境界値と通貨コードを一緒に直します。テストの入力を100から101に変えても、二つの修正を同時に戻すと通貨コードの検証が失敗します。送料の見逃しが隠れる例です。

| 不具合の戻し方 | 入力100 | 入力101 |
| --- | --- | --- |
| 送料と通貨を同時に戻す | 両方のテストが失敗 | 通貨だけ失敗。基準との比較で警告 |
| 送料だけ戻す | 送料のテストが失敗 | テストが通り、guard が停止 |
| 通貨だけ戻す | 通貨のテストが失敗 | 通貨のテストが失敗 |

```sh
tug capture --fix HEAD --split --json
tug capture --fix HEAD --split --write
tug check && tug guard --all
```

- 通常のプレビューや `--auto` の各候補で `splitCount` が2以上なら、同じ関数とテストファイルを選んで `--split` を試します。0でも変更が一つとは限りません。`--auto` との併用はできません。
- 一意で重ならない二項・論理演算子やリテラル値の変更を合わせて、親の関数を完全に復元できる場合に限ります。対象外は終了コード2、上限超過（既定4、`--limit` で変更）は実行せず1です。通常の保存では従来通りまとめて戻します。
- `edits[]` で各変更と検出したテストを確認します。1件でも未確認なら保存せず1を返します。全件検証済みなら `--write` で一つの新規ファイルに個別の主張を保存します。全体の `improved` は全件で向上したときだけ真です。業務上の意味は個別に確認してください。
- `guard --json` が成功しても `witnessLosses[]` を確認します。過去の変更を検出したテスト名が基準から消えて別のテストが検出を続けている場合、改名の可能性もあるため警告にとどめます。同名テスト内の違いは区別できません。再現に失敗したら `changes[].replay` の対象・テスト・過去の検出者を調べ、`tug prove <id>` で再確認します。

### 複数の関数やテストを含む修正

`tug capture --auto` は関数名やファイル名で候補を並べ、既定で上位4組を順に検証します。テストやフィクスチャのディレクトリにある関数は自動選択から外します。修正後のテストが実際に検出できた組だけ、親のテストでも試します。候補数の上限は `--limit 8` などで変更できます。タイムアウトは各実行に適用されます。

全候補を試して検証済みが1組だけの場合に限り、`--auto --write` で保存できます。`ambiguous` は複数組、`incomplete` は上限到達で未検証の候補があり、`unconfirmed` は検証済みが0組です。いずれも終了コード1で、書き込みません。`--json` の `search.attempts` で検出したテスト名と `improved` を確認し、`--target` や `--tests` で絞り込めます。`before: skipped` は親側の検証を省略したことを示します。

保存済みの回帰は同じ関数内で一意に一致する構文を探します。空白や改行の変更に追従し、複数行テンプレートでは前後の行が一致する場合に限り、他の行の追記を残して修正を戻せます。`guard --json` の `adapted` に追従した項目が出ます。候補が重複する場合や対象が別関数に移った場合は確認が必要です。台帳は自動更新しません。

## テストが見逃す処理を探す

```sh
bun run demo
```

注文金額と保存処理を検証するテストは、メール通知を消しても通ります。そこで `expect(mail).toHaveBeenCalledWith(360)` を1行追加し、同じ実験を繰り返します。

| テスト | 通常実行 | 通知を削除 |
| --- | --- | --- |
| 変更前 | 成功 | 見逃す（survived） |
| 通知の検証を追加 | 成功 | 2回とも検出（detected） |

最後に金額計算を固定値へ置き換えると、まだテストは通ります。数量が1種類だけだからです。計算の検証には別の入力やプロパティベーステストが役立ちます。

## 結果の読み方

- **survived** は、実行された処理を特定の方法で壊してもテストが通ったことを示します。仕様上必要な動作か確認してからテストを足します。
- **unreached** は、対象テストで到達を記録できなかった箇所です。テストの選択範囲やスキップも確認します。
- **detected** は、2回ともアサーションが失敗し、タイムアウト以外の失敗についてファイル・階層・テスト名・失敗種別が一致した場合です。端末には検出したテストの一例を表示します。個々の変更と失敗は `--json` で確認できます。
- **undetermined** は証拠不足です。読み込み失敗や例外だけでは検出とみなしません。分類精度はランナーが報告する型やメッセージに依存します。

**guard の更新時**は以前の基準を再検証します。新しい基準を保存するまでは再検証が続きます。以前の held が判定不能になり CI が止まった場合は、基準を更新する前に `tug prove` で原因を確認してください。

[dek の実験](acceptance/dek/README.md)では、同じ修正済みコードに新旧のテストを当てました。`Bun.stripANSI(input).split(...)` のような単一引数の変換を省くと、旧テストは見逃し、色付きログの新テストは2回とも検出しました。既知の回帰1件を対象にした結果です。

## コマンド別の使い方

`audit` と `find` は台帳なしで使えます。

### `audit` でテストと差分を静的に検査

```bash
# リポジトリ全体のテストシアターを静的検査
tug audit

# PR でテスト削除・skip 化・アサーション弱体化・台帳弱体化があれば CI を止める
tug audit --diff origin/main
```

`oxc-parser` による静的チェック：
- 全体検査（`A101`–`A106`）：アサーションゼロ、弱いマッチャーのみ（`toBeDefined` / `toBeTruthy` / `not.toThrow` 等）、リテラル同士のトートロジー（`expect(true).toBe(true)`）、空の `catch {}`、`.skip`/`.only`/`.todo`、テスト対象モジュールの自己モック。
- PR 差分改ざん検知（`A201`–`A204`、すべてエラー）：テスト削除、新規 skip、アサーション弱体化、台帳弱体化（`generate: false` 追加・`retired` 理由なしの主張削除）。

同じファイル・同じ静的な describe 階層で、タイトル以外の呼び出し全体が一意に一致する有効なインラインテストの改名は、A201 の削除扱いになりません。

### `find` でテストの見逃しを探索

```bash
# 現在の PR の変更行にあるつなぎ目だけを引っ張る
tug find --diff origin/main

# git の fix コミット履歴から不具合の多い関数を優先して調べる
tug find --hotspots --top 5

# 特定の関数を直接調べる（大規模モノレポでは --tests や --runner で制御可能）
tug find src/checkout.ts#submitOrder --tests tests/checkout --runner auto --jobs 4

# 生き残った・未到達のつなぎ目から薄型台帳 YAML を自動生成
tug find src/checkout.ts#submitOrder --propose --area checkout --propose-out tug/checkout.yaml
```

`tug find` の動作：
1. 対象シンボル内のつなぎ目候補（副作用呼び出し、`const clean = normalize(raw)` のデータフロー呼び出し、分岐条件、代入、オブジェクトプロパティ引き渡し、戻り値、JSX props）を抽出。`console.log` や `logger.debug` などのノイズ呼び出しは自動除外し、モジュール境界のつなぎ目にはフラグを付けます。
2. 作業ツリーを汚さない隔離コピーに、ファイルシンク＋HTTP シンクの2系統プローブを埋め込み、`Bun.spawn` の子プロセスやブラウザ注入スクリプトまで到達を追跡します。
3. テストファイルごとのランナー（`bun` / `vitest` / `jest` / `playwright`、混在モノレポ対応）を自動判定し、実際に到達したテストファイルだけを並列（`--jobs N`）で実行して、壊しても落ちないつなぎ目を報告します。`--propose`（または `--propose-out <file>`）でそのまま `tug check` を通る `tug/<area>.yaml` を出力できます。

### `check` で台帳を検査し、`prove` で検証

二度と黙って壊れてほしくない重要仕様は `tug/<area>.yaml` に記録します（旧 `confidence/*.yaml` や `joins:` も後方互換で読めます）。**`tests:` は省略可能**で、省略時は実行時の到達マップから該当テストを自動解決します。

```yaml
# tug/signup.yaml
area: signup

claims:
  validation#clear-on-fix:
    text: 入力を直すと、その欄のエラーが消える
    source: defect "#412"
    seams:
      - in: src/form.ts#onChange
        code: validateField(field)

  validation#order:
    text: 入力値の反映後にバリデーションが走る
    source: spec docs/signup.md#validation
    seams:
      - in: src/form.ts#onChange
        order: [setValue, validateField]
```

```bash
# 台帳の規約検査（出どころ・つなぎ目・code/order 実在性・fake 契約・retired・decisions 追記限定）
tug check --base origin/main

# 全主張（または指定主張）を 2 回連続確認つきで証明
tug prove --jobs 4
tug prove signup/validation#clear-on-fix
```

### `guard` と GitHub Action で回帰を検出

初回はデフォルトブランチへの push で `require-baseline: false` とし、基準を保存してから以下の設定にします。台帳を使わない静的監査だけのプロジェクトは `guard: false` を指定できます。最後の台帳を削除すると、比較元の履歴か基準ファイルがある場合、または基準が必須の場合に Action が停止します。比較元を取得し、プロジェクトの依存関係も実行前にインストールしてください。

```yaml
# .github/workflows/tugtest.yml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- uses: hajimism/tugtest@main
  with:
    seed: ${{ secrets.TUG_SEED }}
    require-baseline: true
```

任意の CI から直接実行する場合：

```bash
TUG_SEED="$CI_TUG_SEED" tug guard \
  --base origin/main \
  --baseline .tug/baseline.json \
  --out .tug/guard.json \
  --require-baseline \
  --comment .tug/comment.md
```

- **主張単位のラチェット**：基準で検出できていた壊し方が 2 回連続で生き残った場合、および以前 `held` だった主張が `undetermined`（timeout / 遅延 / 不安定 / ロード失敗）へ劣化した場合、CI を停止します。
- **非公開ホールドアウト破壊**：`TUG_SEED` とコードから決定的に選んだ壊し方を追加検証します（1行のつなぎ目で候補が 2 件未満なら外側の関数スコープへ自動拡張）。非公開の壊し方は標準出力には出さず、生き残ったものだけを PR コメントで開示し、同時に `.tug/disclosed.json` へ保存して手元の `tug prove` で再現できるようにします。
- **Fail-closed**：`--require-baseline` でベースライン欠落・破損時に黙って通るのを防ぎます。

#### CI の実行時間を抑える

明示したテストの組み合わせと名前指定が同じなら、到達確認をまとめて実行します。壊し方ごとの検証は独立しています。通常の主張は既定で条件に合う結果を再利用します。保存した回帰については、テストを明示し、ローカルの静的 import だけで結果が決まる Bun プロジェクトでは、`tug guard --incremental linux-bun-v1` または Action の `incremental-context: linux-bun-v1` で再利用を有効にできます。

- キーはコミットをまたいで維持し、CI イメージや環境変数など外部の条件が変わったら更新してください。静的解析だけでは結果の再現性を保証できません。時刻、乱数、外部サービス、追跡できないデータに依存する場合は `tug guard --all` で毎回検証してください。
- 検証から24時間未満で条件の一致する `held` だけが対象です。再利用しても期限は延びません。主張、テスト、間接的な依存ファイル、追跡対象の設定、ランタイム、タイムアウト、シードの変更時や、動的 import、外部パッケージなどの依存を追えない場合は再検証します。
- 初回と定期検証には `tug guard --all --incremental linux-bun-v1` を使います。信頼できるメインブランチで成功した `.tug/guard.json` を `.tug/baseline.json` として保存し、PR で復元して `--require-baseline` を付けます。Action はデフォルトブランチへの push で guard が成功した場合に基準を更新します。
- `--json` の `reuse.verified` と `reuse.reused` は再検証件数と再利用件数、`reuse.reasons` は理由別の件数、`reuse.oldest` は再利用した中で判明している最古の検証日時です。[規模別の計測結果](acceptance/scale.md)も参照してください。

[実用性の検証記録](acceptance/practical.md)には、実際の修正20件での自動探索結果と、後の版での再現例を記載しています。

### `ask` と `decide` で人間の判断を記録

`source: impl`（コードから推測された仕様）のつなぎ目が壊しても落ちないとき、`tug ask` が具体的な反事実質問と `git blame` の担当者を提示します。

```bash
tug ask --format chat
tug decide app/save#logs ignore --by alice --quote "ベストエフォートの計測ログなので落としても許容する"
```

判断は追記限定の `tug/decisions.jsonl` に保存され、`tug check`（ルール 7 `E107`）が過去の書き換えや削除を検知します。

### エージェントネイティブ CLI（AgentDX）

Claude Code や Cursor などのコーディングエージェントが MCP サーバーなしで迷わず使えるよう設計されています。

```bash
# 全コマンド・フラグ・ワークフロー・終了コードを 1 回の呼び出しで JSON 取得
tug help --json
tug help find --json
tug find --help

# stderr の進捗ログを抑止してコンテキスト消費を最小化
tug find --diff main --json --quiet

# 導入先リポジトリ向けの AGENTS.md ガイド / Agent Skill (SKILL.md) を生成
tug guide
tug guide --format skill > .claude/skills/tugtest/SKILL.md
```

`tug help --json` は全コマンド、`tug help find --json` と `tug find --help --json` は `commands` を `find` に絞った情報を返します。`groups` は目的別の分類、`workflow` は個別に選べる作業例です。`find --hotspots --json` は対象ゼロなら `targets: []` を返します。対象のある探索で `--propose --json` を指定すると草案は `yaml` に入ります。YAMLだけが必要なら `--json` を外します。

- **stdout / stderr の厳格な分離**：`--json` 指定時はエラー時も含めて stdout に `version: 1` の純粋な JSON（エラー時は `{ version: 1, ok: false, error: { code, command, message, hint } }`）のみを出力し、進捗は stderr に分離します。
- **明確な終了コード**：`0`（合格・保持）/ `1`（問題検出・未保持・リグレッション）/ `2`（使い方エラー・`Did you mean` 提案付き）。

---

## ここまでにわかっていること・今後の計画

### 実装・テストで検証済み
- `tug audit` による静的テストシアター検査（`A101`–`A106`）および PR 差分改ざん検知（`A201`–`A204`）。
- ファイルシンク優先＋HTTP シンクフォールバックの 2 系統プローブ（モックされた `fetch` を邪魔せず、子プロセス CLI やテンプレート文字列内ブラウザスクリプトも追跡）。
- マルチランナー実行（`--runner auto|bun|vitest|jest|playwright`）：ファイルごとのランナー自動判定とモノレポ内のサブパッケージ `cwd` 解決、Bun/Vitest/Playwright の JUnit XML パースと Jest `--json` パース。
- 関数呼び出し・データフロー・分岐条件・オブジェクトプロパティ・戻り値・JSX props・呼び出し順序（`order:`）の破壊生成、並列隔離実行（`--jobs N`）、`--tests` 絞り込み、および `tug check` をそのまま通る `tug find --propose` / `--propose-out`。
- `tug guard` のラチェット（`held -> undetermined` 劣化阻止含む）、`TUG_SEED` ホールドアウト破壊、`--require-baseline`、開示済み破壊の `.tug/disclosed.json` によるローカル再現。
- Composite GitHub Action（`action.yml` / `uses: hajimism/tugtest@main`）：Bun セットアップ、`tug audit --diff`、`.tug/baseline.json` キャッシュ、`TUG_SEED` 付き `tug check` + `tug guard`、冪等な PR コメント更新。
- `tug check` ルール 1–4, 6, 7、`tug ask` / `tug decide`。
- 旧判定方式での記録。実プロジェクト `dek`（`b5db9910`、`acceptance/dek/`、11/11 一致・誤保持 0 件）に対するプロセス越え・Chromium ブラウザ越えの到達・破壊検証。

### 未実装（ロードマップ）
- npm パッケージの一般公開（CLI 安定化まで `private: true`）。
- 大規模モノレポ向けの対話型 TUI / HTML レポートビューア。
