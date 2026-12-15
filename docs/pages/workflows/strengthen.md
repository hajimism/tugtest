# Strengthen a test

> The order total is correct. Would we notice if the notification disappeared?

Run `bun run demo` in the tugtest checkout. It creates a temporary project, runs the ordinary test, then calls `tug find order.ts#checkout --json --quiet` before and after this edit.

```diff
  expect(checkout(3, save, mail)).toBe(360);
  expect(save).toHaveBeenCalledWith(360);
+ expect(mail).toHaveBeenCalledWith(360);
```

| Removing `mail(amount)` | Ordinary test | Broken code |
|---|---|---|
| Before | Pass | survived |
| After | Pass | detected |

## Decide when to stop

If notification is required, assert its observable arguments and repeat the same scan. If it is optional telemetry, [confirm intent](/tugtest/workflows/intent/) before pinning it down. A failed import is insufficient evidence.

> Example report — Removing the call now fails the checkout assertion twice. A constant 360 still passes for three items. I'll try a second quantity to check multiplication.

The demo actually tries the constant. In your project, also check the recipient if your mail API accepts one.
