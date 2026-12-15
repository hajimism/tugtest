# Diagnostics

Audit reports A codes. A101, A102 and A105 become errors with `--strict`. A104 stays a warning. Diff findings A201–A204 are errors. Check reports E and W codes. Inspect `fix` for the exact location and repair.

|Code|Action|
|---|---|
|A101|No assertion. Check an observable effect.|
|A102|Only weak matchers. Check the expected value.|
|A103|Tautology. Compare actual output.|
|A104|Empty catch. Assert the expected error.|
|A105|Skipped, focused or pending test. Restore normal execution.|
|A106|Self-mock. Exercise the real module.|
|A201|Deleted test. Check the replacement and title change.|
|A202|New skip. Restore execution.|
|A203|Weakened assertion. Restore the observed property.|
|A204|Weakened ledger. Review generation and retirement.|
|E100|Missing or malformed ledger. Check YAML and IDs.|
|E101|Supply a recognized source.|
|E102|Name the required seam.|
|E103|Resolve file, symbol and unique code or call order.|
|E104|Bind fakes to a contract.|
|E106|Record a retirement reason and remove conflicting live entries.|
|E107|Restore decision history and append through decide.|
|E108|Check the captured edit, source and ID against history.|
|W203|Check an unknown field for typos.|
|W206|No comparison commit. Fetch a base for retirement checks.|
