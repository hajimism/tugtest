# テストを改善する

> 注文金額は正しい。通知だけ消えても気づける？

tugtest のルートで `bun run demo` を実行します。一時プロジェクトで通常テストを実行し、次の変更の前後で `tug find order.ts#checkout --json --quiet` を実行します。

```diff
  expect(checkout(3, save, mail)).toBe(360);
  expect(save).toHaveBeenCalledWith(360);
+ expect(mail).toHaveBeenCalledWith(360);
```

| `mail(amount)` を削除 | 通常テスト | 削除後 |
|---|---|---|
| 変更前 | 成功 | survived |
| 変更後 | 成功 | detected |

## どこまで確かめるか

通知が必須なら観測できる引数を検証し、同じ探索を繰り返します。任意の計測なら固定する前に[意図を確認します](/tugtest/ja/workflows/intent/)。読み込み失敗だけでは証拠になりません。

> 報告例 — 呼び出しを消すと checkout の検証が2回とも失敗しました。ただし数量が3だけなら固定値360でも通ります。掛け算を検証するため、別の数量も試します。

デモの最後で実際に固定値を試します。実プロジェクトの通知 API が宛先を受け取る場合は、宛先も確認してください。
