# tugtest (`tug`)

**コードの部品どうしの「つなぎ目（seam）」を引っ張り、切れたときにテストが本当に気づくかを証明する。**

> **[English README (README.md)](./README.md)**

AI コーディングエージェントは、アサーションを緩めたり、テスト対象を自己モックしたり、別の分岐を触ったりしてテストを緑にできます。従来のカバレッジやユニット向けミューテーションテストでは、CLI サブプロセスや HTTP 通信、ブラウザ内スクリプトをまたぐ「つなぎ目」の破壊を見落とします。

**`tugtest`**（CLI: `tug`）は、TypeScript 向けのつなぎ目検証 CLI です（Bun + `oxc-parser` 製）。電気配線の「引っ張り試験（tug test）」のように、部品どうしをつなぐ箇所（関数呼び出し、データフロー変換、分岐条件、オプション引き渡し、JSX props、呼び出し順序）を壊して、テストが本当に気づくかを検証します。

---

## なぜ tugtest なのか

| 失敗モード | 行カバレッジ | ユニット向けミューテーション (Stryker) | **tugtest (`tug`)** |
| :--- | :---: | :---: | :---: |
| アサーションなし・弱い検証・トートロジーのテストシアター | 見逃す | 一部検知（遅い） | **`tug audit`**（1秒未満・AST 静的検査） |
| PR で AI がテスト削除・`.skip` 追加・`toEqual`→`toBeDefined` 弱体化 | 見逃す | 見逃す | **`tug audit --diff origin/main`** |
| 子プロセス CLI やブラウザ内スクリプトを実行するが結果を検証していない | カバー済みと表示 | プロセス・ブラウザ越え不可 | **`tug find` / `tug prove`**（ファイル＋HTTP 2系統プローブ） |
| ローカルで見える壊し方だけに過剰適合し、CI の未知の故障を見逃す | — | ローカルと CI で同一 | **`tug guard`**（`TUG_SEED` による非公開ホールドアウト破壊） |
| 後続 PR で確信が劣化（または timeout / 不安定化）しても CI が通る | ラチェットなし | 全体しきい値のみ | **`tug guard --require-baseline`**（主張単位ラチェット） |

### 形式手法・PBT との使い分け（どこに `tugtest` が効くのか）

形式手法（TLA+ / Quint / Alloy 等）や PBT（Property-Based Testing、`fast-check` 等）は、複雑な状態遷移・並行処理・金額計算といった **全体の 1〜15% の「核」** を数学的に固めるのに強力です。一方、アプリ全体に敷くのはコストが重すぎますし、証明済みの核の 1 枚外側にある **残り 80〜90% の「部品どうしの配線（ハンドラ・条件分岐・オプション引き渡し・呼び出し順序・モック）」** は守れません。

`tugtest` はそれらを置き換えるのではなく、組み合わせて使う前提で設計しています：
- **純粋コア** と **I/O 配線層** を分けておくと、コアは PBT で固めやすく、配線は `tug` のつなぎ目検証が最も効きます。
- 最初から全関数を台帳に載せる必要はありません。普段は `tug audit` / `tug find --diff` で軽く守り、台帳（`tug/*.yaml`）はクリティカルパス・`--hotspots`・実際に踏んだバグの再発防止（`source: defect`）だけに絞って、`tug guard` のラチェットで二度と再発させない運用が軽快に回ります。

---

## 段階的な導入（設定ゼロ → ラチェット）

最初から YAML 台帳を書く必要はありません。必要な層から順に導入できます。

### Layer 0 — 1秒未満のテスト誠実性ゲート（テスト実行ゼロ）

```bash
# リポジトリ全体のテストシアターを静的検査
tug audit

# PR でテスト削除・skip 化・アサーション弱体化・台帳弱体化があれば CI を止める
tug audit --diff origin/main
```

`oxc-parser` による静的チェック：
- 全体検査（`A101`–`A106`）：アサーションゼロ、弱いマッチャーのみ（`toBeDefined` / `toBeTruthy` / `not.toThrow` 等）、リテラル同士のトートロジー（`expect(true).toBe(true)`）、空の `catch {}`、`.skip`/`.only`/`.todo`、テスト対象モジュールの自己モック。
- PR 差分改ざん検知（`A201`–`A204`、すべてエラー）：テスト削除、新規 skip、アサーション弱体化、台帳弱体化（`generate: false` 追加・`retired` 理由なしの主張削除）。

### Layer 1 — 設定ゼロのつなぎ目探索（`tug find`）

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

### Layer 2 — 薄型台帳と証明（`tug prove` / `tug check`）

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

### Layer 3 — 非公開ホールドアウト付き CI ラチェット（`tug guard` / GitHub Action）

GitHub Actions なら `action.yml` を使って 1 ステップで導入できます：

```yaml
# .github/workflows/tugtest.yml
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

### Layer 4 — 反事実質問による人間意図ループ（`tug ask` / `tug decide`）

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
tug find --help

# stderr の進捗ログを抑止してコンテキスト消費を最小化
tug find --diff main --json --quiet

# 導入先リポジトリ向けの AGENTS.md ガイド / Agent Skill (SKILL.md) を生成
tug guide
tug guide --format skill > .claude/skills/tugtest/SKILL.md
```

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
- 実プロジェクト `dek`（`b5db9910`、`acceptance/dek/`、11/11 一致・誤保持 0 件）に対するプロセス越え・Chromium ブラウザ越えの到達・破壊検証。

### 未実装（ロードマップ）
- npm パッケージの一般公開（CLI 安定化まで `private: true`）。
- 大規模モノレポ向けの対話型 TUI / HTML レポートビューア。
