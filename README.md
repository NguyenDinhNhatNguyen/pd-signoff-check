# PD Signoff Check

Part of [hw-explainers](https://github.com/NguyenDinhNhatNguyen/hw-explainers), with the other hardware tools and the VS Code extension.

Drop in a folder of Innovus, Tempus, Voltus and Pegasus reports and get a sign-off checklist: what passes, what fails, with the report line and a plain explanation. Compare two runs to see what got better or worse.

**Live:** https://nguyendinhnhatnguyen.github.io/pd-signoff-check/

Everything runs in the browser. The page's CSP blocks all network requests, so report files never leave your machine.

![Checklist](docs/screenshot-check.png)

![Report viewer](docs/screenshot-viewer.png)

## What it reads

Reports are recognised by content, not file name. `.gz` files are unpacked in the browser.

| Check | Report | Pass when |
|---|---|---|
| Setup, hold (P&R) | Innovus `timeDesign` summary | WNS ≥ 0 (`-0.000` is flagged for review). A negative WNS is only flagged for review when the run also has the Tempus report for that check, since Tempus is the sign-off number |
| DRV | same summary | no net with max_tran, max_cap, max_fanout or max_length |
| Density | same summary | not graded |
| Setup, hold, recovery, removal (sign-off) | Tempus `report_timing` | no VIOLATED path |
| Remaining violations (sign-off) | Tempus `report_constraint -all_violators` | every section says no paths or no violations |
| DRC | Innovus `verify_drc` | 0 violations |
| Connectivity | Innovus `verifyConnectivity` | no problems (power-net-only problems are flagged for review) |
| Antenna | Innovus `verifyProcessAntenna` | `No Violations Found` |
| DRC, antenna (sign-off) | Pegasus `result.sum`, or a short summary starting `Rules in database: N, rules with results: N, results: N` | `Total DRC Results` = 0, or `results: 0` |
| LVS | Pegasus `.lvsrpt.cls` | `Run Result : MATCH` |
| Placement | Innovus `checkPlace` | `No violations found` and 0 unplaced instances. A summary line counting violations above zero fails; other wording shows as unknown |
| Logic equivalence | Conformal `report_verification` | `Compare Results: PASS` (`ABORT` is flagged for review, `FAIL` fails) |
| IR drop | Voltus `*.main.rpt`, `*.layerbased_ir.rpt` | `Number of Violations` = 0 |
| Power | `report_power` | not graded |

When you compare two runs, a check that appears several times (IR scenarios, base and unc STA) is paired by its path inside each run folder. Runs laid out differently are paired by the closest file path (for example `dyn_act0.1/VDD.main.rpt` with `ir_vdd_dyn_act0.1_main.rpt`); the Report column shows both files, so check the pairing there. Two equally close candidates are left unpaired, shown as new or gone, never guessed.

Limits come only from the reports themselves (for example Voltus `Threshold`). Wording the app has not seen is shown as **Unknown**, never guessed.

## Use

1. Open the page, choose a folder (or drag one in).
2. **Checklist** shows each check with its numbers. **Open** shows the report line and an explanation.
3. **Compare runs** takes run A and run B. A check counts as slipped only when its status got worse, a smaller but still passing slack is shown as Worse without failing the run.

![Compare runs](docs/screenshot-compare.png)

### Command line

The same checks run in a terminal or a script, with Node 18 or later and no install:

```
git clone https://github.com/NguyenDinhNhatNguyen/pd-signoff-check
node pd-signoff-check/cli.js check   <run folder>
node pd-signoff-check/cli.js compare <run A folder> <run B folder>
```

Each row names the report line it comes from. Add `--json` for machine-readable output. Exit code: 0 nothing fails (check) or nothing slipped (compare), 1 a check fails or a status got worse, 2 a usage or file error, so it can gate a `make` target or a CI job.

## Limits

- It reads only the text reports the tools write. It never opens the layout, so it tells how many DRC results each rule has or which layer drops most voltage, not where on the chip they are or why. For that, use the Pegasus results viewer or the Voltus IR map.
- Explanations are general advice, not the rule deck or technology documents.
- Calibre, ICV, OpenROAD reports and Voltus images are not read.
- Samples are a made-up SoC, not a real chip.

## Develop

No build step. Open `site/index.html`, or serve `site/` with any static server.

```
npm test
```

MIT licence.
